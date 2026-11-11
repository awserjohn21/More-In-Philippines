//! Checks the blockchain for clients' Bitcoin payments to lawyers' own addresses. When it
//! can't reach the server, payments stay at waiting and new Bitcoin bookings say the option is
//! temporarily unavailable. This runs when the user pays a lawyer's Bitcoin address and waits
//! for the payment to be detected.
//
// Read-only access to the platform's private Electrum server (the same one Shrike uses), for
// confirming on-chain payments to lawyers' static addresses. The paywall never holds keys and
// never sends anything: it only reads address histories, transactions and the chain height.
//
// The fork Shrike follows has 164-byte block headers after activation, which the `bitcoin`
// crate can't parse. Nothing here parses a header: the chain height comes from the raw header
// subscription, taking only its height. Transactions and addresses are unchanged by the fork,
// so decoding them with the `bitcoin` crate is fine.
//
// electrum-client is blocking, so callers run these functions in tokio's spawn_blocking.

use electrum_client::bitcoin::{Address, Network, Script, ScriptBuf, Transaction, Txid};
use electrum_client::{Client, ConfigBuilder, ElectrumApi};
use std::collections::{HashMap, HashSet};
use std::str::FromStr;

#[derive(Clone, Debug, PartialEq)]
pub struct ElectrumSettings {
    /// `ssl://host:port` or `tcp://host:port`.
    pub url: String,
    /// False accepts any certificate, which a self-signed one on a private network needs.
    /// electrum-client can't pin a certificate, so false means no verification at all.
    pub validate_tls: bool,
    pub network: Network,
    pub timeout_secs: u8,
}

/// Parses an address and checks it belongs to `network`, so a mainnet address is refused on
/// regtest and the other way round.
pub fn parse_address(address: &str, network: Network) -> Result<Address, String> {
    Address::from_str(address.trim())
        .map_err(|e| format!("not a valid Bitcoin address: {e}"))?
        .require_network(network)
        .map_err(|_| format!("address is not for the {network} network"))
}

/// One entry of an address's history. `height` is the block height, or 0 or -1 while the
/// transaction is still in the mempool.
#[derive(Clone, Debug, PartialEq)]
pub struct HistoryEntry {
    pub txid: Txid,
    pub height: i32,
}

/// Everything one watcher pass needs, fetched in one connection.
#[derive(Debug, Default)]
pub struct ChainSnapshot {
    pub tip_height: i64,
    pub histories: HashMap<ScriptBuf, Vec<HistoryEntry>>,
    pub transactions: HashMap<Txid, Transaction>,
}

/// Whether a history entry can pay a request made at `created_height`: still in the mempool,
/// or mined after the request was made.
pub fn is_eligible(height: i32, created_height: i64) -> bool {
    height <= 0 || i64::from(height) > created_height
}

fn connect(settings: &ElectrumSettings) -> Result<Client, String> {
    let config = ConfigBuilder::new()
        .validate_domain(settings.validate_tls)
        .timeout(Some(settings.timeout_secs))
        .retry(1)
        .build();
    Client::from_config(&settings.url, config)
        .map_err(|e| format!("could not connect to Electrum at {}: {e}", settings.url))
}

/// The current chain height, without parsing the header.
fn tip_height(client: &Client) -> Result<i64, String> {
    client
        .block_headers_subscribe_raw()
        .map(|n| n.height as i64)
        .map_err(|e| format!("could not read the chain height: {e}"))
}

/// The current chain height, for a new request's `created_height`: anything mined at or below
/// it is an older payment to the same address and must never match.
pub fn current_height(settings: &ElectrumSettings) -> Result<i64, String> {
    tip_height(&connect(settings)?)
}

/// Fetches the chain height, the history of each watched script, and every transaction that
/// could pay a request. `watch` pairs each script with the oldest `created_height` among its
/// open requests, so older payments to a static address are never downloaded.
pub fn fetch_snapshot(
    settings: &ElectrumSettings,
    watch: &[(ScriptBuf, i64)],
) -> Result<ChainSnapshot, String> {
    let client = connect(settings)?;
    let tip_height = tip_height(&client)?;

    if watch.is_empty() {
        return Ok(ChainSnapshot {
            tip_height,
            ..Default::default()
        });
    }

    let scripts: Vec<&Script> = watch.iter().map(|(s, _)| s.as_script()).collect();
    let raw = client
        .batch_script_get_history(scripts.iter())
        .map_err(|e| format!("could not read address histories: {e}"))?;

    let mut histories = HashMap::new();
    let mut needed: HashSet<Txid> = HashSet::new();
    for ((script, oldest_created), entries) in watch.iter().zip(raw) {
        let entries: Vec<HistoryEntry> = entries
            .into_iter()
            .map(|h| HistoryEntry {
                txid: h.tx_hash,
                height: h.height,
            })
            .collect();
        needed.extend(
            entries
                .iter()
                .filter(|e| is_eligible(e.height, *oldest_created))
                .map(|e| e.txid),
        );
        histories.insert(script.clone(), entries);
    }

    let needed: Vec<Txid> = needed.into_iter().collect();
    let transactions = if needed.is_empty() {
        HashMap::new()
    } else {
        let txs = client
            .batch_transaction_get(needed.iter())
            .map_err(|e| format!("could not fetch transactions: {e}"))?;
        needed.into_iter().zip(txs).collect()
    };

    Ok(ChainSnapshot {
        tip_height,
        histories,
        transactions,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // BIP-173 test vectors.
    const MAINNET_P2WPKH: &str = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
    const REGTEST_P2WPKH: &str = "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080";

    #[test]
    fn an_address_for_the_configured_network_parses() {
        assert!(parse_address(REGTEST_P2WPKH, Network::Regtest).is_ok());
        assert!(parse_address(MAINNET_P2WPKH, Network::Bitcoin).is_ok());
    }

    #[test]
    fn an_address_for_another_network_is_refused() {
        let err = parse_address(MAINNET_P2WPKH, Network::Regtest).unwrap_err();
        assert!(err.contains("regtest"), "{err}");
        assert!(parse_address(REGTEST_P2WPKH, Network::Bitcoin).is_err());
    }

    #[test]
    fn garbage_is_not_an_address() {
        assert!(parse_address("not-an-address", Network::Bitcoin).is_err());
        assert!(parse_address("", Network::Bitcoin).is_err());
    }

    #[test]
    fn surrounding_whitespace_is_ignored() {
        let padded = format!("  {REGTEST_P2WPKH}\n");
        assert!(parse_address(&padded, Network::Regtest).is_ok());
    }

    #[test]
    fn mempool_entries_are_always_eligible() {
        assert!(is_eligible(0, 500));
        assert!(is_eligible(-1, 500));
    }

    #[test]
    fn only_blocks_after_the_request_are_eligible() {
        assert!(!is_eligible(499, 500));
        assert!(!is_eligible(500, 500));
        assert!(is_eligible(501, 500));
    }
}
