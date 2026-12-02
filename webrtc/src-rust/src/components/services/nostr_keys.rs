//! Shared accessor for the per-Host operator Nostr key (`HOST_OPERATOR_NSEC`), used to sign
//! every Host-authored event: the kind-30777 lawyer badge (`nostr_badge.rs`) and the kind-30000
//! host-group roster (`nostr_roster.rs`). Extracted once a second caller needed the same
//! read-env/parse/warn-on-failure logic `nostr_badge.rs` already had inline.
//!
//! Also reads `MAINTAINER_NPUB`, the public key of MoreInLaw's maintainer, whose signature is
//! what makes an entry in the organization directory trustworthy.

use nostr_sdk::prelude::*;
use tracing::warn;

/// Parses `HOST_OPERATOR_NSEC` into a `Keys`. Returns `None` (warn-logged) if the env var is
/// unset, blank, or not a valid key -- callers should treat that as "skip this Nostr publish",
/// never as a hard error, since an unconfigured Host must still be able to run.
pub fn host_operator_keys() -> Option<Keys> {
    let operator_nsec = match std::env::var("HOST_OPERATOR_NSEC") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => {
            warn!("HOST_OPERATOR_NSEC not set — skipping Host-signed Nostr publish");
            return None;
        }
    };

    match Keys::parse(&operator_nsec) {
        Ok(k) => Some(k),
        Err(e) => {
            warn!(error = %e, "HOST_OPERATOR_NSEC is not a valid key — skipping publish");
            None
        }
    }
}

/// Pubkey readers trust for the kind-30778 organization directory: `MAINTAINER_NPUB`. An
/// invalid value is ignored with a single warning.
pub fn maintainer_pubkey() -> Option<PublicKey> {
    static WARNED: std::sync::Once = std::sync::Once::new();
    match std::env::var("MAINTAINER_NPUB") {
        Ok(v) if !v.trim().is_empty() => match PublicKey::parse(v.trim()) {
            Ok(pk) => return Some(pk),
            Err(e) => WARNED.call_once(|| {
                warn!(error = %e, "MAINTAINER_NPUB is not a valid npub; ignoring it");
            }),
        },
        _ => {}
    }
    None
}
