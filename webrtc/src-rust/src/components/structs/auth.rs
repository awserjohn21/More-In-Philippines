use std::collections::HashMap;
use std::sync::Mutex;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

// Login & Signup

/// Request payload for user registration.
#[derive(Deserialize)]
pub struct SignupRequest {
    /// Nostr public key (npub) of the user.
    pub npub: String,
    /// Whether the user is registering as a lawyer.
    pub is_lawyer: bool,
    /// Optional affidavit submission ID to backfill lawyer_id after user creation.
    pub submission_id: Option<i64>,
    /// Optional profile picture URL (public S3 URL from autodrafter bucket).
    pub profile_pic_url: Option<String>,
    /// Optional live-check (liveness challenge) photo captured during account creation,
    /// stored as a base64 data URI. Persisted so it survives until the later
    /// face-comparison step instead of only living in client-side state.
    pub live_check_photo: Option<String>,
}

/// Request payload for verifying a login signature.
#[derive(Deserialize)]
pub struct VerifyLoginRequest {
    /// Nostr public key (npub) of the user.
    pub npub: String,
    /// Digital signature of the challenge.
    pub signature: String,
    /// The event payload associated with the login.
    pub event: NostrEventPayload,
}

/// Request payload for promoting a user to lawyer status.
#[derive(Deserialize)]
pub struct PromotionRequest {
    /// Nostr public key (npub) of the user to be promoted.
    pub npub: String,
}

/// Query parameters for requesting a login challenge.
#[derive(Deserialize)]
pub struct ChallengeQuery {
    /// Nostr public key (npub) for which to generate a challenge.
    pub npub: String,
}

/// How long an issued challenge is allowed to sit unclaimed before the sweeper purges it.
/// Bounds how long a `GET /login/challenge` request (which requires no proof of identity)
/// can occupy memory if the caller never follows up with a verify call — see the
/// login-challenge DoS write-up. Verification itself is untouched by this: a challenge is
/// still consumed and checked exactly as before, this only governs cleanup of abandoned ones.
pub const CHALLENGE_TTL_SECS: i64 = 300;

/// Thread-safe in-memory store for login challenges.
#[derive(Deserialize)]
pub struct ChallengeStore {
    /// Map of npub to their currently active challenge string. Read/written by
    /// `get_challenge` and consumed by `verify_challenge` and friends — untouched by the
    /// TTL/sweep mechanism below.
    pub challenges: Mutex<HashMap<String, String>>,
    /// Map of npub to when their current challenge was issued. Written alongside
    /// `challenges` by `get_challenge`; read only by the periodic sweeper to decide what's
    /// stale. Kept separate so nothing that reads `challenges` needs to change.
    pub created_at: Mutex<HashMap<String, DateTime<Utc>>>,
}

impl ChallengeStore {
    /// Creates a new, empty `ChallengeStore`.
    pub fn new() -> Self {
        Self {
            challenges: Mutex::new(HashMap::new()),
            created_at: Mutex::new(HashMap::new()),
        }
    }
}

/// Metadata used for digital signature verification.
#[derive(Serialize, Deserialize, Debug)]
pub struct CustomMetadata {
    /// The public key associated with the metadata.
    pubkey: String,
    /// A list of tags representing attributes (e.g., ["attr", "is_lawyer", "true"]).
    pub tags: Vec<Vec<String>>,
}

/// Simplified Nostr event used for authentication and metadata exchange.
#[derive(Serialize, Deserialize, Debug)]
pub struct NostrEventPayload {
    /// The event kind (e.g., 0 for metadata, 1 for short text note).
    pub kind: u32,
    /// Unix timestamp of when the event was created.
    pub created_at: u64,
    /// List of tags for additional context (e.g., p-tags, e-tags, custom attributes).
    pub tags: Vec<Vec<String>>,
    /// The main content area of the event.
    pub content: String,
    /// The public key of the event creator.
    pub pubkey: String,
}

impl NostrEventPayload {
    /// Push lawyer metadata \["attr", "is_lawyer", "true"\] to event tags
    pub fn add_as_lawyer(&mut self) -> Result<String, Box<dyn std::error::Error>> {
        if !(self.kind >= 10000 && self.kind <= 20000) {
            return Err("Kind not set for custom metadata".into());
        }

        self.tags.push(vec![
            "attr".to_string(),
            "is_lawyer".to_string(),
            "true".to_string(),
        ]);
        Ok("Added as lawyer".to_string())
    }

    /// Returns a tuple (CustomMetadata, Signature) from an event with attributes and attestation in tags
    pub fn to_custom_metadata_struct_with_sig(
        &self,
    ) -> Result<(CustomMetadata, String), Box<dyn std::error::Error>> {
        let (attr, signature) = match self.extract_metadata() {
            Ok((attr, signature)) => (attr, signature),
            Err(e) => return Err(e),
        };
        Ok((
            CustomMetadata {
                pubkey: self.pubkey.clone(),
                tags: attr,
            },
            signature,
        ))
    }
    /// Returns a tuple (Attribute Vector, Signature) from an event with attributes and attestation in tags
    pub fn extract_metadata(
        &self,
    ) -> Result<(Vec<Vec<String>>, String), Box<dyn std::error::Error>> {
        let mut metadata: Vec<Vec<String>> = vec![];
        let mut signature: String = "".to_string();
        for tag in self.tags.iter() {
            if tag[0] == "attr" {
                metadata.push(tag.clone());
            } else if tag[0] == "attestation" {
                signature = tag[2].to_string();
            } else {
                return Err(format!("Invalid attribute tag \"{}\"", tag[0].as_str()).into());
            }
        }

        Ok((metadata, signature))
    }
}

/// Default for `Claims.approval_status` when decoding a token minted before the field
/// existed. `"approved"` avoids force-logging-out every existing session on deploy.
fn default_claims_approval_status() -> String {
    "approved".to_string()
}

/// JWT Claims structure representing the token payload.
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct Claims {
    /// Subject (usually the user's npub or unique identifier).
    pub sub: String,
    /// Internal database ID of the user.
    pub user_id: i32,
    /// User role (e.g., "user", "lawyer"). For the Host persona this is always the literal
    /// `"super_admin"` -- the wire value, matched against `users.is_super_admin` and every
    /// `role IN ('super_admin', ...)` DB CHECK constraint. "Host" is the product/UI name only;
    /// see `webrtc/docs/Change-Code-docs.md` ("Super Admin vs Host") for why this value is
    /// frozen and every other boundary that must keep using it.
    pub role: String,
    /// Type of token ("access" or "refresh").
    pub token_type: String,
    /// Unique identifier for the token.
    pub jti: Option<String>,
    /// Snapshot of `users.approval_status` ('pending' | 'approved' | 'rejected') at the
    /// time the token was minted. This is advisory, not a security boundary: it can go
    /// stale between issuance and expiry if approval changes mid-session. Only
    /// `verify_bearer` (frontend routing hint) and `refresh_token` (refreshed on rotation)
    /// read it — protected lawyer endpoints still gate through
    /// `require_approved_lawyer_role`'s live DB check. Defaults to `"approved"` so tokens
    /// issued before this field existed still decode.
    #[serde(default = "default_claims_approval_status")]
    pub approval_status: String,
    /// Expiration time as a Unix timestamp.
    pub exp: usize,
}

/// Everything the login gate needs, in one row.
///
/// Deliberately separate from [`UserInfo`]: this carries every persona flag, none of which
/// belong in the profile-shaped struct that `database_query`/`database_admin` select into.
/// `query_as!` requires an exact column↔field match, so widening `UserInfo` would force every
/// one of its ~6 call sites to grow columns it has no use for.
///
/// Deliberately does NOT carry `deactivated_at`: deactivation is checked via a fresh
/// `ensure_account_active` DB read at login time (see `unified_auth::gate_and_issue_session`)
/// rather than off this row, so state can't go stale between the row being fetched and the
/// gate running.
pub struct LoginUserRow {
    pub id: i32,
    pub npub: String,
    pub is_lawyer: bool,
    pub is_super_admin: bool,
    pub is_paralegal: bool,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
}

/// Essential user information for session state.
#[derive(Serialize, Deserialize)]
pub struct UserInfo {
    pub id: i32,
    pub npub: String,
    pub is_lawyer: bool,
    pub approval_status: String,
    pub is_super_admin: bool,
    pub rejection_feedback: Option<String>,
    pub profile_pic_url: Option<String>,
    pub lightning_contact: Option<String>,
    pub consultation_fee_sats: Option<i32>,
    pub onchain_address: Option<String>,
}

/// Request body for approve/reject endpoints. Both fields are optional in the
/// JSON body itself (`#[serde(default)]`) since approve doesn't send feedback
/// and legacy callers may not send submission_id.
#[derive(Deserialize)]
pub struct ReviewLawyerRequest {
    #[serde(default)]
    pub feedback: Option<String>,
    /// The specific submission attempt being decided. `None` for legacy lawyers
    /// whose current submission predates per-submission decision tracking.
    #[serde(default)]
    pub submission_id: Option<i64>,
}

/// One row in the Super Admin lawyer applications list.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct PendingLawyerItem {
    pub user_id: i32,
    pub npub: String,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub full_name: Option<String>,
    pub country: Option<String>,
    pub lawyer_registry_website: Option<String>,
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
    pub created_at: Option<DateTime<Utc>>,
    pub submission_id: Option<i64>,
    pub submission_status: Option<String>,
    pub selfie_key: Option<String>,
    pub affidavit_key: Option<String>,
    pub id_card_key: Option<String>,
    pub profile_pic_url: Option<String>,
    /// Account creation time (distinct from `created_at` above, which is the latest
    /// submission's). Mirrors the inactive-lawyer cleanup worker's eligibility clock.
    pub account_created_at: Option<DateTime<Utc>>,
    pub last_login_at: Option<DateTime<Utc>>,
    pub face_match_distance: Option<f64>,
    pub verified_registry_url: Option<String>,
    pub compliance_fields: Option<serde_json::Value>,
    /// Whether this lawyer currently holds an active platform badge.
    pub has_badge: bool,
    /// Derived from `audit_logs` (category = 'badge'), not a stored column — the
    /// latest badge-request lifecycle event for this lawyer, if any. One of
    /// "pending" / "rejected" / `None` (never requested, or already badged).
    pub badge_request_status: Option<String>,
}

/// Request body for updating a submission's selfie S3 key and/or face-match result.
///
/// Both fields are optional so a failed face-match attempt (which never yields a photo
/// worth keeping) can still report its distance for the Super Admin review screen.
#[derive(Deserialize)]
pub struct SelfieKeyRequest {
    pub selfie_key: Option<String>,
    #[serde(default)]
    pub face_match_distance: Option<f64>,
}

/// One attempt in a lawyer's affidavit submission history, most recent first.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct AffidavitSubmissionHistoryItem {
    pub id: i64,
    pub status: String,
    pub reviewer_notes: Option<String>,
    pub full_name: String,
    pub country: String,
    pub lawyer_registry_website: Option<String>,
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
    pub created_at: DateTime<Utc>,
    pub affidavit_key: Option<String>,
    pub id_card_key: Option<String>,
    pub selfie_key: Option<String>,
    pub face_match_distance: Option<f64>,
    pub verified_registry_url: Option<String>,
    pub compliance_fields: Option<serde_json::Value>,
    pub generic_verification_state: Option<String>,
    pub generic_verification_matched: Option<bool>,
    pub generic_verification_confidence: Option<f64>,
    pub generic_verification_source_url: Option<String>,
    pub generic_verification_checked_at: Option<DateTime<Utc>>,
}

/// Detailed information about a signed-up lawyer.
#[derive(Serialize, Deserialize)]
pub struct LawyerInfo {
    /// Database ID of the lawyer.
    pub id: i32,
    /// Nostr public key of the lawyer.
    pub npub: String,
}

/// Lawyer directory entry including their DB-stored practice areas.
/// Used by `GET /db_api/lawyers` (see [`LawyerInfo`] for the thinner shape used elsewhere).
#[derive(Serialize, Deserialize)]
pub struct LawyerWithSpecialization {
    /// Database ID of the lawyer.
    pub id: i32,
    /// Nostr public key of the lawyer.
    pub npub: String,
    /// Practice areas the lawyer has selected, from `lawyer_practice_areas`.
    pub specialization: Vec<String>,
    /// Whether this lawyer currently has an active (non-revoked) verified-lawyer badge
    /// (`account_badges`, `badge_type = 'lawyer'`). Public/unauthenticated field -- badge
    /// existence itself is not sensitive (it's already visible on the lawyer's own `/badge`
    /// page and, if published, on public Nostr relays via kind 30777), only the underlying
    /// image/detail lookup stays self-scoped by JWT.
    pub has_badge: bool,
}

/// Request wrapper for base64 encoded data.
#[derive(Deserialize)]
pub struct Base64Request {
    /// The base64-encoded string content.
    pub data: String,
}

/// Response indicating the result of a verification check.
#[derive(Serialize)]
pub struct VerificationResponse {
    /// Whether the verification was successful.
    pub valid: bool,
    /// Lawyer's full name, parsed from the IBP verification page. `None` when not valid.
    pub name: Option<String>,
    /// Lawyer's IBP roll number, parsed from the IBP verification page. `None` when not valid.
    pub roll_number: Option<String>,
    /// URL of the lawyer's photo, parsed from the IBP verification page. `None` when not valid.
    pub photo_url: Option<String>,
    /// Lawyer's photo, fetched server-side and base64-encoded as a data URL. `None` when not
    /// valid, or when the photo fetch itself failed (fetch failure does not invalidate the
    /// rest of the verification — name/roll_number remain useful without a photo).
    pub photo_base64: Option<String>,
    /// The registry verification page URL (decoded from the QR code) that this result came
    /// from. `None` when not valid. Lets the frontend persist a Super-Admin-visible "verified
    /// registry link" instead of the previous behavior of computing this then discarding it.
    pub registry_url: Option<String>,
}

/// Internal payload for QR code actions.
#[derive(Serialize)]
pub struct Payload {
    /// ID of the user performing the action.
    pub user_id: u64,
    /// URI relevant to the action.
    pub uri: String,
    /// The specific action name.
    pub action: String,
}

/// Wrapper for external API responses containing data strings.
#[derive(Deserialize)]
pub struct OuterResponse {
    /// The payload string from the response.
    pub data: String,
}

/// Data nested inside API responses.
#[derive(Deserialize)]
pub struct InnerData {
    /// The JWT access token.
    pub access_token: String,
}

/// Parameters for document signing operations.
#[derive(Serialize, Deserialize)]
pub struct DocSigning {
    /// Path or identifier for the key file used for signing.
    pub key_file: String,
}

#[cfg(test)]
mod tests {
    use nostr::{event::kind, types::metadata};

    use super::*;

    #[test]
    fn test_add_attr() {
        let mut event: NostrEventPayload = NostrEventPayload {
            kind: 1,
            created_at: 123,
            tags: vec![],
            content: "".to_string(),
            pubkey: "public key".to_string(),
        };
        event.add_as_lawyer();

        println!("{:?}", event);

        // let metadata_tag: MetadataTag = serde_json::from_str(json).unwrap();

        println!("event: {:?}", event);
    }
}
