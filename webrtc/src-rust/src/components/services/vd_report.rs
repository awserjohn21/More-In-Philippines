//! Builds the sealed message that carries a support ticket to the reporter's own MoreInLaw - Offline
//! phone, where the fix is drafted. A reporter who files a bug or an idea in MoreInLaw - Online and then
//! never sees a draft on their phone is looking at a failure of this file or of the outbox that
//! sends it (`vd_report_outbox.rs`).
//!
//! The ticket becomes a kind-4243 rumor signed by the Host key and gift-wrapped (NIP-59) to the
//! reporter's npub, so a public relay holds only a blob only that reporter can open. The rumor's
//! author is the Host key on purpose: MoreInLaw - Offline drops any `AD_REPORT` whose author isn't the
//! Host it was built to trust.

use nostr_sdk::prelude::*;
use serde_json::{json, Value};

/// Regular (non-replaceable, non-ephemeral) kind; checked against the NIPs kind list.
pub const AD_REPORT_KIND: u16 = 4243;

/// The relays MoreInLaw - Offline listens on (`mls_chat/constants.rs::DEFAULT_RELAYS` there). A report
/// published anywhere else is never seen by the phone.
const VD_DEFAULT_RELAYS: [&str; 5] = [
    "wss://relay.damus.io",
    "wss://relay.snort.social",
    "wss://relay.primal.net",
    "wss://nos.lol",
    "wss://relay.nostr.band",
];

const MAX_ERRORS: usize = 20;
const MAX_ERROR_CHARS: usize = 1_000;
/// `wishlist` is the only severity that means "I'd like this", not "this is broken".
const IDEA_SEVERITY: &str = "wishlist";

pub struct ReportInput<'a> {
    pub ticket_id: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub severity: &'a str,
    pub attached_logs: Option<&'a Value>,
}

/// Relays to publish to: `VD_REPORT_RELAYS` (comma-separated) when set, else MoreInLaw - Offline's own.
pub fn relays() -> Vec<String> {
    relays_from(std::env::var("VD_REPORT_RELAYS").ok().as_deref())
}

fn relays_from(env: Option<&str>) -> Vec<String> {
    let custom: Vec<String> = env
        .unwrap_or_default()
        .split(',')
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .collect();
    if custom.is_empty() {
        VD_DEFAULT_RELAYS.iter().map(|r| r.to_string()).collect()
    } else {
        custom
    }
}

/// The JSON the phone reads. `chunkSha` is the code snapshot MoreInLaw - Online had when this was sent,
/// so the phone knows whether it must sync before drafting.
pub fn rumor_content(input: &ReportInput, chunk_sha: Option<&str>) -> Value {
    let kind = if input.severity == IDEA_SEVERITY {
        "idea"
    } else {
        "bug"
    };
    json!({
        "v": 1,
        "ticket": input.ticket_id.to_string(),
        "kind": kind,
        "title": input.title,
        "text": input.body,
        "errors": client_errors(input.attached_logs),
        "chunkSha": chunk_sha,
    })
}

/// Error-level and fatal (error-boundary crash) browser log lines from the ticket's snapshot. Lines without a level count when
/// they came from an uncaught error, since those carry no level of their own.
fn client_errors(attached_logs: Option<&Value>) -> Vec<String> {
    let Some(entries) = attached_logs
        .and_then(|logs| logs.get("client"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    entries
        .iter()
        .filter(|entry| {
            let level = entry.get("level").and_then(Value::as_str).unwrap_or("");
            let source = entry.get("source").and_then(Value::as_str).unwrap_or("");
            level.eq_ignore_ascii_case("error")
                || level.eq_ignore_ascii_case("fatal")
                || (level.is_empty() && matches!(source, "window.onerror" | "unhandledrejection"))
        })
        .filter_map(|entry| entry.get("message").and_then(Value::as_str))
        .filter(|message| !message.trim().is_empty())
        .take(MAX_ERRORS)
        .map(|message| message.chars().take(MAX_ERROR_CHARS).collect())
        .collect()
}

/// Seals `content` as a kind-4243 rumor from `host_keys` to `receiver`.
pub fn build_gift_wrap(
    host_keys: &Keys,
    receiver: &PublicKey,
    content: &Value,
) -> Result<Event, String> {
    let rumor = EventBuilder::new(Kind::Custom(AD_REPORT_KIND), content.to_string(), [])
        .to_unsigned_event(host_keys.public_key());
    EventBuilder::gift_wrap(host_keys, receiver, rumor, None)
        .map_err(|e| format!("failed to gift-wrap the ticket: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input<'a>(severity: &'a str, logs: Option<&'a Value>) -> ReportInput<'a> {
        ReportInput {
            ticket_id: 42,
            title: "Button does nothing",
            body: "I tap Save and nothing happens",
            severity,
            attached_logs: logs,
        }
    }

    #[test]
    fn wishlist_is_an_idea_and_everything_else_is_a_bug() {
        assert_eq!(
            rumor_content(&input("wishlist", None), None)["kind"],
            "idea"
        );
        for severity in ["critical", "grave", "serious", "normal", "minor"] {
            assert_eq!(rumor_content(&input(severity, None), None)["kind"], "bug");
        }
    }

    #[test]
    fn the_rumor_carries_the_fixed_contract_fields() {
        let content = rumor_content(&input("normal", None), Some("abc123"));
        assert_eq!(content["v"], 1);
        assert_eq!(content["ticket"], "42");
        assert_eq!(content["title"], "Button does nothing");
        assert_eq!(content["text"], "I tap Save and nothing happens");
        assert_eq!(content["chunkSha"], "abc123");
        assert_eq!(content["errors"], json!([]));
    }

    #[test]
    fn chunk_sha_is_null_when_there_are_no_chunks_yet() {
        assert!(rumor_content(&input("normal", None), None)["chunkSha"].is_null());
    }

    #[test]
    fn only_error_lines_are_sent() {
        let logs = json!({"client": [
            {"level": "error", "message": "TypeError: x is undefined"},
            {"level": "warn", "message": "slow"},
            {"level": "ERROR", "message": "second"},
            {"message": "uncaught", "source": "window.onerror"},
            {"message": "plain log with no level"},
            {"level": "error", "message": "   "},
        ], "server": [{"level": "error", "message": "server side, not sent"}]});
        let errors = rumor_content(&input("normal", Some(&logs)), None)["errors"].clone();
        assert_eq!(
            errors,
            json!(["TypeError: x is undefined", "second", "uncaught"])
        );
    }

    #[test]
    fn fatal_lines_count_as_errors() {
        let logs = json!({"client": [
            {"level": "fatal", "message": "boundary crash"},
            {"level": "FATAL", "message": "second crash"},
        ]});
        let errors = rumor_content(&input("normal", Some(&logs)), None)["errors"].clone();
        assert_eq!(errors, json!(["boundary crash", "second crash"]));
    }

    #[test]
    fn errors_are_capped_in_number_and_length() {
        let many: Vec<Value> = (0..50)
            .map(|i| json!({"level": "error", "message": format!("e{i}")}))
            .collect();
        let long = json!({"client": [{"level": "error", "message": "x".repeat(5_000)}]});
        let capped = rumor_content(&input("normal", Some(&json!({ "client": many }))), None);
        assert_eq!(capped["errors"].as_array().unwrap().len(), MAX_ERRORS);
        let trimmed = rumor_content(&input("normal", Some(&long)), None);
        assert_eq!(
            trimmed["errors"][0].as_str().unwrap().chars().count(),
            MAX_ERROR_CHARS
        );
    }

    #[test]
    fn a_ticket_without_logs_sends_no_errors() {
        assert_eq!(
            rumor_content(&input("normal", None), None)["errors"],
            json!([])
        );
        let no_client = json!({"mode": "latest_error"});
        assert_eq!(
            rumor_content(&input("normal", Some(&no_client)), None)["errors"],
            json!([])
        );
    }

    #[test]
    fn only_the_reporter_can_open_the_gift_wrap_and_the_host_is_its_author() {
        let host = Keys::generate();
        let reporter = Keys::generate();
        let stranger = Keys::generate();
        let content = rumor_content(&input("normal", None), Some("abc"));

        let wrap = build_gift_wrap(&host, &reporter.public_key(), &content).unwrap();
        assert_eq!(wrap.kind, Kind::GiftWrap);

        let opened = nip59::UnwrappedGift::from_gift_wrap(&reporter, &wrap).unwrap();
        assert_eq!(opened.sender, host.public_key());
        assert_eq!(opened.rumor.kind, Kind::Custom(AD_REPORT_KIND));
        assert_eq!(opened.rumor.pubkey, host.public_key());
        let sent: Value = serde_json::from_str(&opened.rumor.content).unwrap();
        assert_eq!(sent, content);

        assert!(nip59::UnwrappedGift::from_gift_wrap(&stranger, &wrap).is_err());
    }

    #[test]
    fn relays_default_to_visiondrafters_and_can_be_overridden() {
        assert_eq!(relays_from(None).len(), 5);
        assert_eq!(relays_from(Some(" , ")).len(), 5);
        assert_eq!(
            relays_from(Some("wss://a.example, wss://b.example")),
            vec!["wss://a.example".to_string(), "wss://b.example".to_string()]
        );
    }
}
