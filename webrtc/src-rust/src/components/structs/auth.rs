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
    /// The key's signed login challenge, exactly as a login sends it. Needed to create an
    /// account or to make a client an applicant; absent only from older phone builds, whose
    /// repeat posts for an account that already exists are still answered.
    #[serde(default)]
    pub login: Option<VerifyLoginRequest>,
}

/// Who is signing in. Anything but these two is refused with 400, so a typo in the phone app
/// fails loudly instead of quietly falling back to the web (cookie-only) behaviour.
#[derive(Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LoginClient {
    #[default]
    Web,
    Native,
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
    /// `"native"` from the phone app, which cannot read the refresh cookie and so asks for the
    /// token in the response body. Absent from the web login.
    #[serde(default)]
    pub client: LoginClient,
    /// The user was shown that this key has no account and chose to register it as a client.
    /// Absent means an unknown key is refused with `USER_NOT_FOUND`, so pasting a mistyped key
    /// can never create an account by itself.
    #[serde(default)]
    pub register_if_new: bool,
}

/// Body of `POST /api/login/refresh` for a caller that cannot send the refresh cookie.
#[derive(Deserialize)]
pub struct RefreshBody {
    #[serde(default)]
    pub refresh_token: Option<String>,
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
    /// User role (e.g., "client", "lawyer"). For the Host persona this is `structs::roles::HOST_ROLE`
    /// (currently `"super_admin"`), matched against `users.role` and the role CHECK constraints.
    /// "Host" is the product/UI name, and the stored value is being renamed to it in stages: until
    /// stage C, a token may carry EITHER name, so never compare this to the literal -- use
    /// `roles::is_host_role`. See `webrtc/docs/Change-Code-docs.md` ("Super Admin vs Host") and
    /// `db/migrations/SHARED_DB_CATCHUP.md` for the stages and what stays frozen.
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
/// Deliberately separate from [`UserInfo`]: this carries the account's `role` and the approval
/// columns the gate reads, which don't belong in the profile-shaped struct that
/// `database_query`/`database_admin` select into. `query_as!` requires an exact column↔field
/// match, so widening `UserInfo` would force every one of its ~6 call sites to grow columns it
/// has no use for.
///
/// Deliberately does NOT carry `deactivated_at`: deactivation is checked via a fresh
/// `ensure_account_active` DB read at login time (see `unified_auth::gate_and_issue_session`)
/// rather than off this row, so state can't go stale between the row being fetched and the
/// gate running.
pub struct LoginUserRow {
    pub id: i32,
    pub npub: String,
    /// `users.role`: one of `client` / `lawyer` / `paralegal` / `super_admin`.
    pub role: String,
    pub approval_status: String,
    pub rejection_feedback: Option<String>,
}

/// Essential user information for session state.
///
/// `role` is the source of truth. `is_lawyer` / `is_super_admin` are derived from it in the
/// SELECT (`role = 'lawyer' AS "is_lawyer!"`) and still serialised, so existing clients keep
/// working for one release; they are removed together with the `users` booleans in the contract
/// migration. Nothing in the backend should read them to make a decision -- use `role`.
#[derive(Serialize, Deserialize)]
pub struct UserInfo {
    pub id: i32,
    pub npub: String,
    pub role: String,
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
    /// Reject only: what the lawyer must change (`affidavit`, `id_card`, `details`). Empty from
    /// older callers and on a last attempt, when there is nothing left to resubmit.
    #[serde(default)]
    pub parts: Vec<String>,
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
    pub created_at: Option<DateTime<Utc>>,
    pub submission_id: Option<i64>,
    pub submission_status: Option<String>,
    pub profile_pic_url: Option<String>,
    /// Account creation time (distinct from `created_at` above, which is the latest
    /// submission's). Mirrors the inactive-lawyer cleanup worker's eligibility clock.
    pub account_created_at: Option<DateTime<Utc>>,
    pub last_login_at: Option<DateTime<Utc>>,
    /// Whether this lawyer currently holds an active platform badge.
    pub has_badge: bool,
    /// Derived from `audit_logs` (category = 'badge'), not a stored column — the
    /// latest badge-request lifecycle event for this lawyer, if any. One of
    /// "pending" / "rejected" / `None` (never requested, or already badged).
    pub badge_request_status: Option<String>,
    /// The phone's own screening of the latest submission's affidavit, read from its signed
    /// manifest. Self-reported, never checked by the server; `None` for older phones.
    pub classification_label: Option<String>,
    pub classification_confidence: Option<f64>,
}

/// How many lawyers are in each approval state, for the list's filter tabs.
#[derive(Debug, Default, Serialize)]
pub struct LawyerStatusCounts {
    pub all: i64,
    pub pending: i64,
    /// Pending with a submission to review: the "Needs review" tab.
    pub needs_review: i64,
    /// Pending with nothing submitted (legacy imports).
    pub no_submission: i64,
    pub approved: i64,
    pub rejected: i64,
    /// Lawyers whose latest badge event is an open request.
    pub badge_requests: i64,
}

/// One page of the Super Admin lawyer applications list.
#[derive(Debug, Serialize)]
pub struct PendingLawyerPage {
    pub items: Vec<PendingLawyerItem>,
    /// Rows under the requested status, across every page.
    pub total: i64,
    pub counts: LawyerStatusCounts,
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
    pub created_at: DateTime<Utc>,
    pub affidavit_key: Option<String>,
    pub id_card_key: Option<String>,
    pub selfie_key: Option<String>,
    pub face_match_distance: Option<f64>,
    pub verified_registry_url: Option<String>,
    pub generic_verification_state: Option<String>,
    pub generic_verification_matched: Option<bool>,
    pub generic_verification_confidence: Option<f64>,
    pub generic_verification_source_url: Option<String>,
    pub generic_verification_checked_at: Option<DateTime<Utc>>,
    /// The keys point at ciphertext under a still-live file key.
    pub encrypted: bool,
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
#[derive(Serialize, Deserialize, sqlx::FromRow)]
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
    /// The lawyer's legal name, set at approval (`lawyer_profiles.verified_name`) and public (the Roll
    /// of Attorneys already lists it): the lawyer card shows it first.
    pub verified_name: Option<String>,
    /// Last Nostr display name the lawyer saved through MoreInLaw - Online; fallback when relays fail.
    pub nostr_display_name: Option<String>,
    /// Where the lawyer is, as a geohash saved with their profile (`lawyer_profiles.geohash`); the
    /// app decodes it to sort "nearest". The city name is not stored: the app reads it from the
    /// lawyer's Nostr profile (`label.municipality`).
    pub geohash: Option<String>,
    /// Whole years since admission to the bar, worked out from `lawyer_profiles.practicing_since`.
    pub years_of_practice: Option<i32>,
}

/// One page of the lawyer directory: `GET /db_api/lawyers` with a paging option.
#[derive(Serialize)]
pub struct LawyerDirectoryPage {
    pub items: Vec<LawyerWithSpecialization>,
    /// Lawyers matching the area filter and search, across every page.
    pub total: i64,
    /// Practice areas at least one listed lawyer practises, for the area filter.
    pub areas: Vec<String>,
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
    use super::*;

    const BODY: &str = r#"{"npub":"npub1x","signature":"sig","event":
        {"kind":22242,"created_at":1,"tags":[],"content":"c","pubkey":"ab"}}"#;

    #[test]
    fn a_login_body_without_register_if_new_does_not_register() {
        let req: VerifyLoginRequest = serde_json::from_str(BODY).unwrap();
        assert!(!req.register_if_new);
    }

    #[test]
    fn register_if_new_is_read_when_sent() {
        let mut body: serde_json::Value = serde_json::from_str(BODY).unwrap();
        body["register_if_new"] = serde_json::json!(true);
        let req: VerifyLoginRequest = serde_json::from_value(body).unwrap();
        assert!(req.register_if_new);
    }
}
