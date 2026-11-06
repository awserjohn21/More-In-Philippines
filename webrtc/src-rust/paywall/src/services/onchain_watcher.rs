// src/services/onchain_watcher.rs
//
// Confirms on-chain payments to lawyers' static addresses. Every few seconds it reads the open
// requests (watch_status 'awaiting' or 'seen') from btcpay_onchain_payments, asks the private
// Electrum server what has been paid to those addresses, and moves each request along:
//
//   awaiting -> seen       an output pays the address exactly expected_amount_sats
//   seen     -> confirmed  the payment has reached the required confirmations (paid = TRUE)
//   seen     -> awaiting   the payment vanished from the address history (reorg or replaced)
//   awaiting -> expired    nothing matched before expires_at
//
// BTCPay rows leave watch_status NULL and are never touched here. The deciding logic is the
// pure `plan` function, so it can be tested without a database or an Electrum server.

use crate::services::electrum::{self, ChainSnapshot, ElectrumSettings};
use electrum_client::bitcoin::{Network, ScriptBuf, Transaction, Txid};
use serde_json::json;
use sqlx::{Pool, Postgres, Row};
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::time::Duration;

/// Outputs below this can't be relayed, so no amount is ever set under it.
// Used by pick_amount, which PR 2's /generate-onchain-payment calls. Remove the allow then.
#[cfg_attr(not(test), allow(dead_code))]
pub const DUST_LIMIT_SATS: i64 = 546;

#[derive(Clone, Debug, PartialEq)]
pub struct OnchainSettings {
    pub electrum: ElectrumSettings,
    pub required_confirmations: i64,
    pub poll_seconds: u64,
    /// The most a booking's amount may sit below the fee (see `pick_amount`).
    pub max_amount_offset_sats: i64,
}

impl OnchainSettings {
    pub fn network(&self) -> Network {
        self.electrum.network
    }
}

// ==================== Amount picking ====================

/// The amount a new request should ask for: the fee minus the smallest offset (1, 2, 3, ...
/// sats) whose amount no open request to the same address is using. Below the fee rather than
/// above it, so a client never pays more than the lawyer's rate. None if every allowed amount
/// is taken, or the fee is too small to go under it without dropping below the dust limit.
// Called by PR 2's /generate-onchain-payment. Remove the allow then.
#[cfg_attr(not(test), allow(dead_code))]
pub fn pick_amount(fee_sats: i64, max_offset_sats: i64, taken: &HashSet<i64>) -> Option<i64> {
    let max_offset = max_offset_sats.min(fee_sats - DUST_LIMIT_SATS - 1);
    (1..=max_offset)
        .map(|offset| fee_sats - offset)
        .find(|amount| !taken.contains(amount))
}

// ==================== Planning (pure) ====================

#[derive(Clone, Debug, PartialEq)]
pub enum WatchStatus {
    Awaiting,
    Seen,
}

#[derive(Clone, Debug)]
pub struct OpenRequest {
    pub id: i32,
    pub script: ScriptBuf,
    pub expected_amount_sats: i64,
    pub created_height: i64,
    pub status: WatchStatus,
    pub txid: Option<Txid>,
    pub confirmations: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Seen {
        id: i32,
        txid: Txid,
        vout: u32,
        amount_sats: i64,
        confirmations: i64,
    },
    Confirmations {
        id: i32,
        confirmations: i64,
    },
    Confirmed {
        id: i32,
        confirmations: i64,
    },
    Reverted {
        id: i32,
    },
}

/// Blocks on top of and including the one holding the transaction; 0 while in the mempool.
pub fn confirmations(tip_height: i64, tx_height: i32) -> i64 {
    if tx_height <= 0 {
        0
    } else {
        (tip_height - i64::from(tx_height) + 1).max(0)
    }
}

/// The output of `tx` paying `script` exactly `amount_sats`, if any.
fn matching_output(tx: &Transaction, script: &ScriptBuf, amount_sats: i64) -> Option<u32> {
    tx.output
        .iter()
        .position(|out| &out.script_pubkey == script && out.value.to_sat() as i64 == amount_sats)
        .map(|vout| vout as u32)
}

/// Decides what changes for each open request, given one consistent snapshot of the chain.
pub fn plan(requests: &[OpenRequest], snapshot: &ChainSnapshot, required: i64) -> Vec<Action> {
    let mut actions = Vec::new();
    // Outputs already used by a seen request, or matched earlier in this pass.
    let mut claimed: HashSet<(Txid, u32)> = HashSet::new();
    for r in requests {
        if let (WatchStatus::Seen, Some(txid)) = (&r.status, r.txid) {
            if let Some(tx) = snapshot.transactions.get(&txid) {
                if let Some(vout) = matching_output(tx, &r.script, r.expected_amount_sats) {
                    claimed.insert((txid, vout));
                }
            }
        }
    }

    for r in requests {
        let history = snapshot.histories.get(&r.script);
        let height_of =
            |txid: Txid| history.and_then(|h| h.iter().find(|e| e.txid == txid).map(|e| e.height));

        match (&r.status, r.txid) {
            (WatchStatus::Seen, Some(txid)) => match height_of(txid) {
                None => actions.push(Action::Reverted { id: r.id }),
                Some(height) => {
                    let confs = confirmations(snapshot.tip_height, height);
                    if confs >= required {
                        actions.push(Action::Confirmed {
                            id: r.id,
                            confirmations: confs,
                        });
                    } else if confs != r.confirmations {
                        actions.push(Action::Confirmations {
                            id: r.id,
                            confirmations: confs,
                        });
                    }
                }
            },
            // A seen row always has a txid; one without is treated as still awaiting.
            _ => {
                let Some(history) = history else { continue };
                let found = history
                    .iter()
                    .filter(|e| electrum::is_eligible(e.height, r.created_height))
                    .find_map(|e| {
                        let tx = snapshot.transactions.get(&e.txid)?;
                        let vout = matching_output(tx, &r.script, r.expected_amount_sats)?;
                        (!claimed.contains(&(e.txid, vout))).then_some((e, vout))
                    });
                if let Some((entry, vout)) = found {
                    claimed.insert((entry.txid, vout));
                    let confs = confirmations(snapshot.tip_height, entry.height);
                    actions.push(Action::Seen {
                        id: r.id,
                        txid: entry.txid,
                        vout,
                        amount_sats: r.expected_amount_sats,
                        confirmations: confs,
                    });
                    if confs >= required {
                        actions.push(Action::Confirmed {
                            id: r.id,
                            confirmations: confs,
                        });
                    }
                }
            }
        }
    }
    actions
}

// ==================== The loop ====================

/// Runs forever. main.rs restarts it if it ever returns, like the other background jobs.
pub async fn onchain_watcher(db: Pool<Postgres>, settings: OnchainSettings) {
    let pause = Duration::from_secs(settings.poll_seconds.max(1));
    loop {
        if let Err(e) = run_once(&db, &settings).await {
            eprintln!("[onchain watcher] pass failed: {e}");
        }
        tokio::time::sleep(pause).await;
    }
}

async fn run_once(db: &Pool<Postgres>, settings: &OnchainSettings) -> Result<(), String> {
    expire_stale(db).await?;

    let requests = load_open_requests(db, settings.network()).await?;
    if requests.is_empty() {
        return Ok(());
    }

    // One history lookup per address, going back to its oldest open request.
    let mut oldest: HashMap<ScriptBuf, i64> = HashMap::new();
    for r in &requests {
        oldest
            .entry(r.script.clone())
            .and_modify(|h| *h = (*h).min(r.created_height))
            .or_insert(r.created_height);
    }
    let watch: Vec<(ScriptBuf, i64)> = oldest.into_iter().collect();

    // A seen request's transaction is always in the eligible range (in the mempool, or mined
    // after the request was made), so the snapshot already includes it.
    let electrum_settings = settings.electrum.clone();
    let snapshot =
        tokio::task::spawn_blocking(move || electrum::fetch_snapshot(&electrum_settings, &watch))
            .await
            .map_err(|e| format!("Electrum task panicked: {e}"))??;

    for action in plan(&requests, &snapshot, settings.required_confirmations) {
        if let Err(e) = apply(db, &action).await {
            eprintln!("[onchain watcher] could not apply {action:?}: {e}");
        }
    }
    Ok(())
}

async fn expire_stale(db: &Pool<Postgres>) -> Result<(), String> {
    sqlx::query(
        "UPDATE btcpay_onchain_payments
            SET watch_status = 'expired'
          WHERE watch_status = 'awaiting' AND expires_at < now()",
    )
    .execute(db)
    .await
    .map_err(|e| format!("could not expire stale requests: {e}"))?;
    Ok(())
}

async fn load_open_requests(
    db: &Pool<Postgres>,
    network: Network,
) -> Result<Vec<OpenRequest>, String> {
    let rows = sqlx::query(
        "SELECT id, address, expected_amount_sats, created_height, watch_status,
                txid, confirmations
           FROM btcpay_onchain_payments
          WHERE watch_status IN ('awaiting', 'seen')",
    )
    .fetch_all(db)
    .await
    .map_err(|e| format!("could not load open requests: {e}"))?;

    let mut requests = Vec::with_capacity(rows.len());
    for row in rows {
        let id: i32 = row.get("id");
        let address: String = row.get("address");
        let script = match electrum::parse_address(&address, network) {
            Ok(a) => a.script_pubkey(),
            Err(e) => {
                eprintln!("[onchain watcher] request {id} skipped, its address {address}: {e}");
                continue;
            }
        };
        let txid = row
            .get::<Option<String>, _>("txid")
            .and_then(|t| Txid::from_str(&t).ok());
        let status = match row.get::<String, _>("watch_status").as_str() {
            "seen" => WatchStatus::Seen,
            _ => WatchStatus::Awaiting,
        };
        requests.push(OpenRequest {
            id,
            script,
            expected_amount_sats: row.get("expected_amount_sats"),
            created_height: i64::from(row.get::<i32, _>("created_height")),
            status,
            txid,
            confirmations: i64::from(row.get::<i32, _>("confirmations")),
        });
    }
    Ok(requests)
}

/// Each update is guarded by the status it expects, so a concurrent change (another paywall
/// instance, or a request expiring meanwhile) makes it a no-op rather than a wrong write.
async fn apply(db: &Pool<Postgres>, action: &Action) -> Result<(), sqlx::Error> {
    match action {
        Action::Seen {
            id,
            txid,
            vout,
            amount_sats,
            confirmations,
        } => {
            let result = sqlx::query(
                "UPDATE btcpay_onchain_payments
                    SET watch_status = 'seen', txid = $2, vout = $3,
                        amount_received_sats = $4, lawyer_amount_sats = $4,
                        platform_fee_sats = 0, confirmations = $5
                  WHERE id = $1 AND watch_status = 'awaiting'",
            )
            .bind(id)
            .bind(txid.to_string())
            .bind(*vout as i32)
            .bind(amount_sats)
            .bind(*confirmations as i32)
            .execute(db)
            .await;
            match result {
                Ok(_) => Ok(()),
                // Another request already holds this output: leave this one awaiting.
                Err(e) if is_unique_violation(&e) => {
                    eprintln!("[onchain watcher] {txid}:{vout} already funds another request");
                    Ok(())
                }
                Err(e) => Err(e),
            }
        }
        Action::Confirmations { id, confirmations } => {
            sqlx::query(
                "UPDATE btcpay_onchain_payments SET confirmations = $2
                  WHERE id = $1 AND watch_status = 'seen'",
            )
            .bind(id)
            .bind(*confirmations as i32)
            .execute(db)
            .await?;
            Ok(())
        }
        Action::Confirmed { id, confirmations } => {
            let row = sqlx::query(
                "UPDATE btcpay_onchain_payments
                    SET watch_status = 'confirmed', confirmations = $2, paid = TRUE,
                        paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP)
                  WHERE id = $1 AND watch_status = 'seen'
              RETURNING lawyer_id, client_id, txid, amount_received_sats",
            )
            .bind(id)
            .bind(*confirmations as i32)
            .fetch_optional(db)
            .await?;
            if let Some(row) = row {
                notify_confirmed(db, *id, &row).await;
            }
            Ok(())
        }
        Action::Reverted { id } => {
            sqlx::query(
                "UPDATE btcpay_onchain_payments
                    SET watch_status = 'awaiting', txid = NULL, vout = NULL,
                        amount_received_sats = NULL, lawyer_amount_sats = NULL,
                        confirmations = 0
                  WHERE id = $1 AND watch_status = 'seen'",
            )
            .bind(id)
            .execute(db)
            .await?;
            eprintln!("[onchain watcher] request {id}: its payment left the chain, awaiting again");
            Ok(())
        }
    }
}

/// The same two notifications the BTCPay path sends on settlement. Log-and-continue: the
/// payment is already confirmed on-chain, and a failed insert must not undo that.
/// create_notification_once keeps a retry from writing a second row.
async fn notify_confirmed(db: &Pool<Postgres>, payment_id: i32, row: &sqlx::postgres::PgRow) {
    let lawyer_id: i32 = row.get("lawyer_id");
    let client_id: Option<i64> = row.get("client_id");
    let txid: Option<String> = row.get("txid");
    let amount_sats: Option<i64> = row.get("amount_received_sats");

    let npub = |id: i64| async move {
        sqlx::query_scalar::<_, String>("SELECT npub FROM users WHERE id = $1")
            .bind(id)
            .fetch_optional(db)
            .await
            .ok()
            .flatten()
    };

    if let Some(client_id) = client_id {
        let body = json!({
            "lawyer_npub": npub(i64::from(lawyer_id)).await,
            "amount_sats": amount_sats,
            "txid": txid,
        })
        .to_string();
        if let Err(e) = crate::services::notifications::create_notification_once(
            db,
            client_id as i32,
            "onchain_success",
            "Onchain payment success",
            Some(&body),
            i64::from(payment_id),
        )
        .await
        {
            eprintln!("[onchain watcher] onchain_success notification failed: {e}");
        }

        let lawyer_body = json!({
            "client_npub": npub(client_id).await,
            "amount_sats": amount_sats,
            "txid": txid,
        })
        .to_string();
        if let Err(e) = crate::services::notifications::create_notification_once(
            db,
            lawyer_id,
            "payment_received",
            "Payment received",
            Some(&lawyer_body),
            i64::from(payment_id),
        )
        .await
        {
            eprintln!("[onchain watcher] payment_received notification failed: {e}");
        }
    }
}

fn is_unique_violation(e: &sqlx::Error) -> bool {
    matches!(e, sqlx::Error::Database(db) if db.code().as_deref() == Some("23505"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::electrum::HistoryEntry;
    use electrum_client::bitcoin::absolute::LockTime;
    use electrum_client::bitcoin::transaction::Version;
    use electrum_client::bitcoin::{Amount, TxOut};

    // ---------- pick_amount ----------

    #[test]
    fn the_first_amount_is_one_sat_under_the_fee() {
        assert_eq!(pick_amount(50_000, 999, &HashSet::new()), Some(49_999));
    }

    #[test]
    fn taken_amounts_are_skipped() {
        let taken: HashSet<i64> = [49_999, 49_998].into();
        assert_eq!(pick_amount(50_000, 999, &taken), Some(49_997));
    }

    #[test]
    fn no_amount_when_every_offset_is_taken() {
        let taken: HashSet<i64> = (49_997..50_000).collect();
        assert_eq!(pick_amount(50_000, 3, &taken), None);
    }

    #[test]
    fn never_goes_down_to_the_dust_limit() {
        // A 1,000-sat fee leaves offsets 1..=453 (amounts 999 down to 547).
        let taken: HashSet<i64> = (548..1_000).collect();
        assert_eq!(pick_amount(1_000, 999, &taken), Some(547));
        let taken: HashSet<i64> = (547..1_000).collect();
        assert_eq!(pick_amount(1_000, 999, &taken), None);
        assert_eq!(pick_amount(DUST_LIMIT_SATS + 1, 999, &HashSet::new()), None);
    }

    // ---------- confirmations ----------

    #[test]
    fn confirmations_count_the_block_itself() {
        assert_eq!(confirmations(100, 100), 1);
        assert_eq!(confirmations(102, 100), 3);
        assert_eq!(confirmations(100, 0), 0);
        assert_eq!(confirmations(100, -1), 0);
    }

    // ---------- plan ----------

    fn script(byte: u8) -> ScriptBuf {
        // Any distinct scripts do: plan only compares them.
        ScriptBuf::from_bytes(vec![0x00, 0x14, byte, byte, byte])
    }

    fn tx_paying(outputs: &[(ScriptBuf, i64)], salt: u32) -> Transaction {
        Transaction {
            version: Version::TWO,
            lock_time: LockTime::from_consensus(salt), // makes each txid distinct
            input: vec![],
            output: outputs
                .iter()
                .map(|(s, sats)| TxOut {
                    value: Amount::from_sat(*sats as u64),
                    script_pubkey: s.clone(),
                })
                .collect(),
        }
    }

    fn awaiting(id: i32, s: &ScriptBuf, amount: i64, created_height: i64) -> OpenRequest {
        OpenRequest {
            id,
            script: s.clone(),
            expected_amount_sats: amount,
            created_height,
            status: WatchStatus::Awaiting,
            txid: None,
            confirmations: 0,
        }
    }

    fn snapshot(tip: i64, history: &[(&ScriptBuf, &Transaction, i32)]) -> ChainSnapshot {
        let mut snap = ChainSnapshot {
            tip_height: tip,
            ..Default::default()
        };
        for (s, tx, height) in history {
            let txid = tx.compute_txid();
            snap.histories
                .entry((*s).clone())
                .or_default()
                .push(HistoryEntry {
                    txid,
                    height: *height,
                });
            snap.transactions.insert(txid, (*tx).clone());
        }
        snap
    }

    #[test]
    fn an_exact_payment_in_the_mempool_is_seen() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        let actions = plan(&[awaiting(7, &a, 49_999, 100)], &snap, 1);
        assert_eq!(
            actions,
            vec![Action::Seen {
                id: 7,
                txid: tx.compute_txid(),
                vout: 0,
                amount_sats: 49_999,
                confirmations: 0
            }]
        );
    }

    #[test]
    fn a_wrong_amount_does_not_match() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 50_000)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        assert!(plan(&[awaiting(7, &a, 49_999, 100)], &snap, 1).is_empty());
    }

    #[test]
    fn a_payment_to_another_address_does_not_match() {
        let (a, b) = (script(1), script(2));
        let tx = tx_paying(&[(b.clone(), 49_999)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        assert!(plan(&[awaiting(7, &a, 49_999, 100)], &snap, 1).is_empty());
    }

    #[test]
    fn a_payment_mined_before_the_request_does_not_match() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let snap = snapshot(120, &[(&a, &tx, 90)]);
        assert!(plan(&[awaiting(7, &a, 49_999, 100)], &snap, 1).is_empty());
    }

    #[test]
    fn a_payment_mined_with_enough_confirmations_is_seen_and_confirmed_at_once() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let snap = snapshot(102, &[(&a, &tx, 101)]);
        let actions = plan(&[awaiting(7, &a, 49_999, 100)], &snap, 2);
        assert!(matches!(
            actions[0],
            Action::Seen {
                confirmations: 2,
                ..
            }
        ));
        assert_eq!(
            actions[1],
            Action::Confirmed {
                id: 7,
                confirmations: 2
            }
        );
    }

    #[test]
    fn two_requests_with_different_amounts_each_find_their_own_output() {
        let a = script(1);
        let tx1 = tx_paying(&[(a.clone(), 49_999)], 1);
        let tx2 = tx_paying(&[(a.clone(), 49_998)], 2);
        let snap = snapshot(100, &[(&a, &tx1, 0), (&a, &tx2, 0)]);
        let reqs = [awaiting(1, &a, 49_998, 100), awaiting(2, &a, 49_999, 100)];
        let actions = plan(&reqs, &snap, 1);
        assert!(actions.contains(&Action::Seen {
            id: 1,
            txid: tx2.compute_txid(),
            vout: 0,
            amount_sats: 49_998,
            confirmations: 0
        }));
        assert!(actions.contains(&Action::Seen {
            id: 2,
            txid: tx1.compute_txid(),
            vout: 0,
            amount_sats: 49_999,
            confirmations: 0
        }));
    }

    #[test]
    fn one_output_never_funds_two_requests() {
        // Shouldn't happen (open amounts are unique per address), but if it does, only the
        // first request gets the output.
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        let reqs = [awaiting(1, &a, 49_999, 100), awaiting(2, &a, 49_999, 100)];
        let actions = plan(&reqs, &snap, 1);
        assert_eq!(actions.len(), 1);
        assert!(matches!(actions[0], Action::Seen { id: 1, .. }));
    }

    #[test]
    fn an_output_held_by_a_seen_request_is_not_matched_again() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        let mut seen = awaiting(1, &a, 49_999, 100);
        seen.status = WatchStatus::Seen;
        seen.txid = Some(tx.compute_txid());
        let actions = plan(&[seen, awaiting(2, &a, 49_999, 100)], &snap, 1);
        assert!(actions.is_empty(), "{actions:?}");
    }

    #[test]
    fn a_seen_payment_gains_confirmations_then_confirms() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let mut seen = awaiting(1, &a, 49_999, 100);
        seen.status = WatchStatus::Seen;
        seen.txid = Some(tx.compute_txid());

        let snap = snapshot(101, &[(&a, &tx, 101)]);
        assert_eq!(
            plan(&[seen.clone()], &snap, 3),
            vec![Action::Confirmations {
                id: 1,
                confirmations: 1
            }]
        );

        let snap = snapshot(103, &[(&a, &tx, 101)]);
        assert_eq!(
            plan(&[seen], &snap, 3),
            vec![Action::Confirmed {
                id: 1,
                confirmations: 3
            }]
        );
    }

    #[test]
    fn unchanged_confirmations_produce_no_write() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let mut seen = awaiting(1, &a, 49_999, 100);
        seen.status = WatchStatus::Seen;
        seen.txid = Some(tx.compute_txid());
        seen.confirmations = 1;
        let snap = snapshot(101, &[(&a, &tx, 101)]);
        assert!(plan(&[seen], &snap, 3).is_empty());
    }

    #[test]
    fn a_seen_payment_that_disappears_is_reverted() {
        let a = script(1);
        let tx = tx_paying(&[(a.clone(), 49_999)], 1);
        let mut seen = awaiting(1, &a, 49_999, 100);
        seen.status = WatchStatus::Seen;
        seen.txid = Some(tx.compute_txid());
        let snap = snapshot(101, &[]);
        assert_eq!(plan(&[seen], &snap, 1), vec![Action::Reverted { id: 1 }]);
    }

    #[test]
    fn a_transaction_with_several_outputs_reports_the_right_vout() {
        let (a, b) = (script(1), script(2));
        let tx = tx_paying(&[(b.clone(), 10_000), (a.clone(), 49_999)], 1);
        let snap = snapshot(100, &[(&a, &tx, 0)]);
        let actions = plan(&[awaiting(7, &a, 49_999, 100)], &snap, 1);
        assert!(matches!(actions[0], Action::Seen { vout: 1, .. }));
    }
}
