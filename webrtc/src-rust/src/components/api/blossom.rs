//! Blossom endpoints for encrypted chat attachments (AD-101 M5).
//!
//! Our Actix backend *is* the Blossom server here (option 8 in the plan) -- these routes serve
//! BUD-01/02/06 and a BUD-04 mirror `PUT /media/mirror`, deliberately not BUD-05 (media
//! transcode, would destroy the AEAD), 09, or 12. Auth is a signed kind-24242 event, not a JWT
//! -- see `authentication::blossom_auth`. `GET` is authenticated *and* conversation-scoped,
//! a deliberate deviation from BUD-01's open-read default -- do not "fix" this back to spec.

use actix_web::{http::Method, http::StatusCode, web, HttpRequest, HttpResponse};
use futures_util::StreamExt;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::time::Duration;
use tracing::{error, info, warn};

use crate::components::api::chat::{ensure_participant, get_or_create_conversation};
use crate::components::authentication::blossom_auth::{
    authorize_blossom_request, hex_pubkey_to_npub, require_x_tag, tag_value,
};
use crate::components::authentication::chat_auth::resolve_chat_peer;
use crate::components::errors::ApiError;
use crate::components::services::attachment_lifecycle::{lifecycle_config, restore_withdrawn};
use crate::components::services::audit_log;
use crate::components::services::blossom_store;
use crate::components::structs::auth::Claims;

/// Ciphertext is plaintext + a 16-byte AEAD tag, so the server's cap is the largest client-side
/// tier (50 MB for mp4, per the Policy section) plus a small safety margin -- not the bare 25 MB
/// most attachments are capped at. Per-type policy itself is enforced client-side (M4); this is
/// only the backstop against a client that skips that check.
const MAX_UPLOAD_BYTES: usize = 50 * 1024 * 1024 + 4096;

/// Builds a JSON `{error, code}` body (this repo's mandated shape) *and* sets `X-Reason`
/// (what a spec-conformant Blossom client expects) on the same response -- see the plan's note
/// that these two conventions conflict and both should be emitted.
fn blossom_error(status: StatusCode, message: &str, code: &str) -> HttpResponse {
    HttpResponse::build(status)
        .insert_header(("X-Reason", message.to_string()))
        .json(serde_json::json!({ "error": message, "code": code }))
}

/// This server's own `host` (host:port as the client sees it), matching the `.host`-based
/// `server` tag the frontend signs -- see `blossomAuth.ts`.
fn our_host(req: &HttpRequest) -> String {
    req.connection_info().host().to_string()
}

/// Absolute base for the descriptor `url`s this server hands out. Behind the deploy's Caddy the
/// backend is served at `https://D/backend/...` with the prefix stripped before it gets here,
/// so Caddy passes it back as `X-Forwarded-Prefix` -- without it the descriptor would point at
/// `https://D/media/<sha>`, which is the SPA, not this server.
fn base_url(req: &HttpRequest) -> String {
    let conn = req.connection_info();
    let prefix = forwarded_prefix(
        req.headers()
            .get("x-forwarded-prefix")
            .and_then(|v| v.to_str().ok()),
    );
    format!("{}://{}{}", conn.scheme(), conn.host(), prefix)
}

/// Accepts only a plain `/segment[/segment]` path; anything else (empty, relative, `..`, odd
/// characters) is ignored rather than echoed into a URL.
fn forwarded_prefix(header: Option<&str>) -> &str {
    let Some(raw) = header else { return "" };
    let prefix = raw.trim_end_matches('/');
    let valid = prefix.starts_with('/')
        && prefix[1..].split('/').all(|seg| {
            !seg.is_empty()
                && seg != ".."
                && seg
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        });
    if valid {
        prefix
    } else {
        ""
    }
}

/// Strips a `.ext` suffix some clients append to the sha256 in a `GET`/`HEAD` path -- the
/// extension is a client-side MIME hint only; storage is keyed on the bare hash.
fn strip_extension(sha256_ext: &str) -> &str {
    sha256_ext.split('.').next().unwrap_or(sha256_ext)
}

/// Resolves the conversation a chat upload belongs to from its signed `p` tag (the recipient's
/// hex pubkey) -- required, not optional. Without it the blob would only ever be fetchable by
/// the uploader themselves, since the conversation-scoped `GET` check has nothing to scope by.
///
/// The recipient must be allowed to chat, exactly as for a text message: this goes through
/// `chat_auth::resolve_chat_peer`, so an unknown or ineligible recipient gets the same 403
/// (no probing which npubs exist) and naming yourself is a 400. The conversation is still
/// created if new -- an MLS chat's first attachment can precede any other call that would
/// create it -- but only ever between two accounts that may chat.
async fn resolve_conversation(
    pool: &PgPool,
    uploader_user_id: i32,
    tags: &[Vec<String>],
) -> Result<i64, ApiError> {
    let peer_hex = tag_value(tags, "p").ok_or_else(|| {
        ApiError::BadRequest("Upload auth event missing p (recipient) tag".into())
    })?;
    let peer_npub = hex_pubkey_to_npub(peer_hex)?;
    let peer_id = resolve_chat_peer(pool, uploader_user_id, &peer_npub).await?;

    get_or_create_conversation(pool, uploader_user_id, peer_id)
        .await
        .map_err(ApiError::Db)
}

/// Records a newly-stored blob. Idempotent on `sha256` -- a client retrying a failed upload (or
/// our own mirror re-pulling one already mirrored) is not an error, since content-addressing
/// means the same hash is always the same bytes (AD-101: MIP-04's per-encryption nonce makes a
/// genuine cross-user collision cryptographically implausible).
async fn record_blob(
    pool: &PgPool,
    sha256: &str,
    size_bytes: i64,
    uploader_user_id: i32,
    conversation_id: i64,
) -> Result<(), ApiError> {
    sqlx::query!(
        "INSERT INTO blobs (sha256, size_bytes, mime_type, uploader_user_id, conversation_id)
         VALUES ($1, $2, 'application/octet-stream', $3, $4)
         ON CONFLICT (sha256) DO NOTHING",
        sha256,
        size_bytes,
        uploader_user_id,
        conversation_id,
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// `HEAD /media/upload` -- BUD-06 preflight. Reads the size the client intends to upload from
/// `X-Content-Length` (BUD-06's own header, distinct from the real `Content-Length` of this
/// bodyless HEAD request) and rejects early if it's over the cap, so an oversized file fails
/// fast instead of after a full upload.
pub async fn preflight_upload(req: HttpRequest) -> HttpResponse {
    let claimed_size = req
        .headers()
        .get("X-Content-Length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());

    match claimed_size {
        Some(size) if size > MAX_UPLOAD_BYTES => blossom_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "File too large",
            "PAYLOAD_TOO_LARGE",
        ),
        _ => HttpResponse::Ok().finish(),
    }
}

/// `PUT /media/upload` -- BUD-02. Authorizes via the signed kind-24242 event and resolves the
/// conversation from its `p` tag BEFORE reading the body, so a request that isn't allowed never
/// costs the memory of up to `MAX_UPLOAD_BYTES`. Then streams the body while hashing (capped as
/// it goes), checks the token's `x` tag names that hash, and writes the blob into
/// `messaging_bucket()`.
pub async fn upload_blob(
    req: HttpRequest,
    mut payload: web::Payload,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let content_length = req
        .headers()
        .get(actix_web::http::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());

    let content_length = match content_length {
        Some(len) => len,
        None => {
            return Ok(blossom_error(
                StatusCode::LENGTH_REQUIRED,
                "Content-Length is required",
                "LENGTH_REQUIRED",
            ))
        }
    };

    if content_length > MAX_UPLOAD_BYTES {
        return Ok(blossom_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "File too large",
            "PAYLOAD_TOO_LARGE",
        ));
    }

    let host = our_host(&req);
    // Everything about the token except its `x` tag, which needs the body's hash.
    let auth = authorize_blossom_request(&req, pool.get_ref(), "upload", None, &host).await?;
    let conversation_id = resolve_conversation(pool.get_ref(), auth.user_id, &auth.tags).await?;

    let mut hasher = Sha256::new();
    let mut bytes = Vec::with_capacity(content_length);

    while let Some(chunk) = payload.next().await {
        let chunk =
            chunk.map_err(|e| ApiError::BadRequest(format!("Error reading upload body: {e}")))?;
        if bytes.len() + chunk.len() > MAX_UPLOAD_BYTES {
            return Ok(blossom_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "File too large",
                "PAYLOAD_TOO_LARGE",
            ));
        }
        hasher.update(&chunk);
        bytes.extend_from_slice(&chunk);
    }

    let sha_hex = hex::encode(hasher.finalize());
    require_x_tag(&auth.tags, &sha_hex)?;

    let size_bytes = bytes.len();
    blossom_store::put_blob(&sha_hex, bytes)
        .await
        .map_err(|e| {
            error!(error = ?e, sha256 = %sha_hex, "[blossom] failed to store uploaded blob");
            ApiError::Internal("Failed to store blob".into())
        })?;

    record_blob(
        pool.get_ref(),
        &sha_hex,
        size_bytes as i64,
        auth.user_id,
        conversation_id,
    )
    .await?;

    info!(
        sha256 = %sha_hex,
        size_bytes,
        user_id = auth.user_id,
        conversation_id,
        "[blossom] direct PUT /media/upload stored in our storage"
    );

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "url": format!("{}/media/{}", base_url(&req), sha_hex),
        "sha256": sha_hex,
        "size": size_bytes,
    })))
}

/// `GET`/`HEAD /media/{sha256_ext}`. Authenticated and conversation-scoped -- refuses a caller
/// who isn't the uploader or the uploader's peer in the conversation the blob belongs to, and
/// refuses a withdrawn blob (lifecycle, AD-101 Phase 6) even though the underlying storage
/// object still exists.
pub async fn get_blob(
    req: HttpRequest,
    path: web::Path<String>,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let sha_hex = strip_extension(&path).to_string();
    let host = our_host(&req);

    let auth =
        authorize_blossom_request(&req, pool.get_ref(), "get", Some(&sha_hex), &host).await?;

    let row = sqlx::query!(
        "SELECT uploader_user_id, conversation_id, withdrawn_at FROM blobs WHERE sha256 = $1",
        sha_hex
    )
    .fetch_optional(pool.get_ref())
    .await?
    .ok_or_else(|| ApiError::NotFound("Blob not found".into()))?;

    if row.withdrawn_at.is_some() {
        return Err(ApiError::attachment_withdrawn(
            "This attachment is no longer available, but can be restored",
        ));
    }

    if !is_conversation_participant(
        pool.get_ref(),
        auth.user_id,
        row.uploader_user_id,
        row.conversation_id,
    )
    .await?
    {
        return Err(ApiError::Forbidden(
            "You are not a participant of the conversation this blob belongs to".into(),
        ));
    }

    // Feeds the lifecycle sweeper's withdrawal check (`services::attachment_lifecycle`).
    // Best-effort, never blocks the response. Recorded *before* the storage read, not after:
    // the authorization above is what proves this was a real, permitted access, and a transient
    // storage failure shouldn't cost the blob a week of its retention clock.
    //
    // This is a backstop, not the primary signal -- see `touch_conversation_blobs`, which bumps
    // the whole conversation on open. Keeping this per-blob bump too is deliberate: it covers a
    // direct fetch that doesn't go through opening the thread. It also fires on HEAD, which is
    // correct -- a HEAD is a deliberate reachability check, not a render.
    let _ = sqlx::query!(
        "UPDATE blobs SET last_accessed_at = now() WHERE sha256 = $1",
        sha_hex
    )
    .execute(pool.get_ref())
    .await;

    let bytes = blossom_store::get_blob(&sha_hex)
        .await
        .map_err(|e| {
            error!(error = ?e, sha256 = %sha_hex, "[blossom] failed to read blob from storage");
            ApiError::Internal("Failed to read blob".into())
        })?
        .ok_or_else(|| ApiError::NotFound("Blob not found in storage".into()))?;

    let mut response = HttpResponse::Ok();
    response
        .content_type("application/octet-stream")
        // Deliberate BUD-01 deviation: no `Access-Control-Allow-Origin: *`, and no caching --
        // see "Blobs readable by hash" in the plan's threat model.
        .insert_header(("Cache-Control", "private, no-store"));

    if req.method() == Method::HEAD {
        return Ok(response
            .insert_header(("Content-Length", bytes.len()))
            .finish());
    }

    Ok(response.body(bytes))
}

/// Shared by `get_blob` and `restore_blob`: is `user_id` allowed to act on a blob owned by
/// `uploader_user_id`, scoped to `conversation_id`? True for the uploader themselves, or for
/// the uploader's peer in that conversation (a 1:1-chat platform, so at most one conversation
/// per user pair -- see `api/blossom.rs`'s M5 notes on why no per-attachment conversation
/// disambiguation is needed here).
async fn is_conversation_participant(
    pool: &PgPool,
    user_id: i32,
    uploader_user_id: i32,
    conversation_id: Option<i64>,
) -> Result<bool, ApiError> {
    if user_id == uploader_user_id {
        return Ok(true);
    }
    let Some(conversation_id) = conversation_id else {
        return Ok(false);
    };
    Ok(sqlx::query!(
        "SELECT 1 AS present FROM conversations
         WHERE id = $1 AND (user_a_id = $2 OR user_b_id = $2)",
        conversation_id,
        user_id
    )
    .fetch_optional(pool)
    .await?
    .is_some())
}

/// `POST /media/{sha256_ext}/restore` -- self-service restoration of a lifecycle-withdrawn blob
/// (AD-101 Phase 6). Deliberately **not** an IT/support-mediated action: clearing `withdrawn_at`
/// is a harmless flag flip with no storage-recovery cost (the underlying GCS object was never
/// touched by withdrawal), so either conversation participant can do it themselves, the same way
/// they're already authorized to `GET` the blob. Idempotent -- restoring an already-available
/// blob is a no-op, not an error.
///
/// Uses a dedicated `t=restore` verb (not `t=get`) so a `GET` auth token can't be replayed here.
pub async fn restore_blob(
    req: HttpRequest,
    path: web::Path<String>,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let sha_hex = strip_extension(&path).to_string();
    let host = our_host(&req);

    let auth =
        authorize_blossom_request(&req, pool.get_ref(), "restore", Some(&sha_hex), &host).await?;

    let row = sqlx::query!(
        "SELECT uploader_user_id, conversation_id, withdrawn_at FROM blobs WHERE sha256 = $1",
        sha_hex
    )
    .fetch_optional(pool.get_ref())
    .await?
    .ok_or_else(|| ApiError::NotFound("Blob not found".into()))?;

    if !is_conversation_participant(
        pool.get_ref(),
        auth.user_id,
        row.uploader_user_id,
        row.conversation_id,
    )
    .await?
    {
        return Err(ApiError::Forbidden(
            "You are not a participant of the conversation this blob belongs to".into(),
        ));
    }

    if row.withdrawn_at.is_some() {
        if !restore_withdrawn(pool.get_ref(), &sha_hex).await? {
            return Err(ApiError::NotFound("Blob not found".into()));
        }

        info!(sha256 = %sha_hex, user_id = auth.user_id, "[blossom] attachment self-service restored");

        audit_log::log_event(
            pool.get_ref(),
            audit_log::LogEventParams {
                category: "attachment",
                event_type: "attachment.restored",
                severity: "info",
                actor_user_id: Some(auth.user_id),
                actor_npub: None,
                actor_role: None,
                message: "Chat attachment self-service restored after lifecycle withdrawal",
                details: Some(serde_json::json!({ "sha256": sha_hex })),
            },
        )
        .await;
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "sha256": sha_hex, "restored": true })))
}

/// Marks every live blob in a conversation as accessed. Called when a participant opens the
/// conversation (`chat::mark_read`) and when they open the recovery panel
/// (`list_conversation_attachments`) -- this is the signal the withdrawal sweep should actually
/// key on: "nobody has opened this conversation in N days," not "nobody clicked this particular
/// file." Without it the clock is asymmetric -- `AttachmentBubble` decrypts images and videos
/// eagerly on render (a URL-leak-hardening decision) so they bump on scroll-past, while documents
/// only bump on an explicit download. Two files with identical relevance would then expire on
/// different schedules for a purely presentational reason.
///
/// - `withdrawn_at IS NULL` guard: opening a conversation must never un-withdraw anything.
///   Un-withdrawal is the explicit, audited `restore_blob` action, not a side effect of scrolling.
/// - The one-hour floor makes this a no-op on all but the first open per hour, so a chatty client
///   can't rewrite every row on every reconnect. Withdrawal granularity is measured in days;
///   hourly resolution is far finer than it needs to be.
pub async fn touch_conversation_blobs(pool: &PgPool, conversation_id: i64) {
    let _ = sqlx::query!(
        "UPDATE blobs SET last_accessed_at = now()
         WHERE conversation_id = $1
           AND withdrawn_at IS NULL
           AND last_accessed_at < now() - interval '1 hour'",
        conversation_id
    )
    .execute(pool)
    .await;
}

#[derive(serde::Serialize)]
struct AttachmentStatus {
    sha256: String,
    size_bytes: i64,
    uploaded_at: chrono::DateTime<chrono::Utc>,
    last_accessed_at: chrono::DateTime<chrono::Utc>,
    withdrawn_at: Option<chrono::DateTime<chrono::Utc>>,
    /// When the sweeper will withdraw this blob if nothing touches it first. `None` once already
    /// withdrawn -- server-computed so the client never hardcodes the withdrawal default, which
    /// is env-tunable (`ATTACHMENT_WITHDRAWAL_AFTER_SECS`).
    withdraws_at: Option<chrono::DateTime<chrono::Utc>>,
    /// When the sweeper will permanently erase this blob. `None` while still live.
    erases_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// `GET /api/chat/conversations/{id}/attachments` -- the lifecycle status of every blob recorded
/// against this conversation, for the archive/recovery panel (AD-101 Phase 6). Mounted under the
/// `/chat` scope (not `/api/blossom`) so it inherits `require_chat_participant`: a pending or
/// rejected lawyer holds a full lawyer-role JWT by design (see `authentication::lawyer_auth`), and
/// plain bearer auth alone would let them enumerate a conversation's attachment index.
///
/// JWT-authed rather than a Blossom kind-24242 token -- this is our own metadata about our own
/// `blobs` rows, not a Blossom protocol operation (same reasoning as `verify_nominated_server`
/// below). Blob *bytes* still require a per-blob signed token; this route returns none.
///
/// Returns hashes and timestamps only. It structurally cannot return filenames or real MIME
/// types: `record_blob` stores `'application/octet-stream'` and the real values live only inside
/// the MLS-encrypted `imeta` tag, which the server never sees. The panel joins this against its
/// own decrypted message history, client-side, keyed on sha256.
pub async fn list_conversation_attachments(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let conversation_id = path.into_inner();
    ensure_participant(pool.get_ref(), conversation_id, claims.user_id).await?;

    // Opening the archive panel is unambiguously deliberate access to the whole set.
    touch_conversation_blobs(pool.get_ref(), conversation_id).await;

    let cfg = lifecycle_config();

    let rows = sqlx::query!(
        "SELECT sha256, size_bytes, uploaded_at, last_accessed_at, withdrawn_at
         FROM blobs
         WHERE conversation_id = $1
         ORDER BY uploaded_at DESC",
        conversation_id
    )
    .fetch_all(pool.get_ref())
    .await?;

    let blobs: Vec<AttachmentStatus> = rows
        .into_iter()
        .map(|r| {
            let (withdraws_at, erases_at) = cfg.projected_dates(r.withdrawn_at, r.last_accessed_at);
            AttachmentStatus {
                sha256: r.sha256,
                size_bytes: r.size_bytes,
                uploaded_at: r.uploaded_at,
                last_accessed_at: r.last_accessed_at,
                withdrawn_at: r.withdrawn_at,
                withdraws_at,
                erases_at,
            }
        })
        .collect();

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "conversation_id": conversation_id,
        // The client must age-compare against *our* clock, not the browser's -- a skewed device
        // would otherwise show a wrong "expires in N days" or mislabel a still-mirroring blob as
        // permanently erased.
        "server_now": chrono::Utc::now(),
        "withdrawal_after_secs": cfg.withdrawal_after_secs,
        "erasure_after_secs": cfg.erasure_after_secs,
        "blobs": blobs,
    })))
}

#[derive(Deserialize)]
pub struct MirrorRequestBody {
    pub url: String,
}

/// `PUT /media/mirror` -- BUD-04, pull direction only. Fetches `body.url` (a nominated
/// third-party server, per AD-101 Phase 6/M8) and writes the result into our own storage, so
/// every attachment ends up in our bucket regardless of which server a user picked.
///
/// SSRF-guarded: resolves the target host's DNS and rejects loopback/link-local/private-range
/// addresses, and follows no redirects at all (simpler and strictly safer than validating each
/// hop). This is a hard prerequisite of pull-based mirroring, not optional hardening -- our
/// backend is fetching a URL an ordinary, unvetted user supplied.
pub async fn mirror_blob(
    req: HttpRequest,
    body: web::Json<MirrorRequestBody>,
    pool: web::Data<PgPool>,
) -> Result<HttpResponse, ApiError> {
    let host = our_host(&req);

    // Hash isn't known until after the fetch, so auth doesn't check `x` here -- we read the
    // claimed hash from the event's own tags and verify the fetched bytes against it below.
    let auth = authorize_blossom_request(&req, pool.get_ref(), "upload", None, &host).await?;
    let claimed_sha = tag_value(&auth.tags, "x")
        .ok_or_else(|| ApiError::BadRequest("Mirror auth event missing x tag".into()))?
        .to_lowercase();
    let conversation_id = resolve_conversation(pool.get_ref(), auth.user_id, &auth.tags).await?;

    info!(
        source_url = %body.url,
        sha256 = %claimed_sha,
        user_id = auth.user_id,
        "[blossom] PUT /media/mirror requested -- pulling from nominated server into our storage"
    );

    // A retried mirror (our own resilience retries, or a repeat call from the client) for a
    // blob we already have is a no-op, not an error -- skip the fetch entirely.
    if blossom_store::blob_exists(&claimed_sha)
        .await
        .unwrap_or(false)
    {
        info!(sha256 = %claimed_sha, "[blossom] mirror target already present in our storage, skipping fetch");
        let size_bytes = sqlx::query_scalar!(
            "SELECT size_bytes FROM blobs WHERE sha256 = $1",
            claimed_sha
        )
        .fetch_optional(pool.get_ref())
        .await?
        .unwrap_or(0);
        record_blob(
            pool.get_ref(),
            &claimed_sha,
            size_bytes,
            auth.user_id,
            conversation_id,
        )
        .await?;
        return Ok(HttpResponse::Ok().json(serde_json::json!({
            "url": format!("{}/media/{}", base_url(&req), claimed_sha),
            "sha256": claimed_sha,
        })));
    }

    let target = url::Url::parse(&body.url)
        .map_err(|_| ApiError::BadRequest("Invalid mirror target URL".into()))?;
    let vetted_addrs = assert_safe_mirror_target(&target).await?;

    info!(url = %target, "[blossom] fetching bytes from nominated server");

    // Bounded, like `verify_nominated_server`'s client: a target that stalls must not hold a
    // backend worker (and the bytes read so far) open indefinitely.
    let client = pinned_client_builder(&target, &vetted_addrs)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| ApiError::Internal(format!("Failed to build mirror HTTP client: {e}")))?;

    let response = client.get(target.clone()).send().await.map_err(|e| {
        warn!(error = ?e, url = %target, "[blossom] mirror fetch failed");
        ApiError::BadRequest("Could not fetch the mirror target".into())
    })?;

    if !response.status().is_success() {
        return Err(ApiError::BadRequest(format!(
            "Mirror target responded with {}",
            response.status()
        )));
    }

    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|e| ApiError::BadRequest(format!("Error reading mirror response: {e}")))?;
        if bytes.len() + chunk.len() > MAX_UPLOAD_BYTES {
            return Err(ApiError::BadRequest(
                "Mirror target response too large".into(),
            ));
        }
        bytes.extend_from_slice(&chunk);
    }

    let actual_sha = hex::encode(Sha256::digest(&bytes));
    if actual_sha != claimed_sha {
        return Err(ApiError::BadRequest(
            "Mirrored bytes do not match the expected hash".into(),
        ));
    }

    let size_bytes = bytes.len();
    blossom_store::put_blob(&actual_sha, bytes)
        .await
        .map_err(|e| {
            error!(error = ?e, sha256 = %actual_sha, "[blossom] failed to store mirrored blob");
            ApiError::Internal("Failed to store mirrored blob".into())
        })?;

    record_blob(
        pool.get_ref(),
        &actual_sha,
        size_bytes as i64,
        auth.user_id,
        conversation_id,
    )
    .await?;

    info!(
        sha256 = %actual_sha,
        size_bytes,
        source_url = %target,
        "[blossom] mirror complete -- blob now lives in our storage too"
    );

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "url": format!("{}/media/{}", base_url(&req), actual_sha),
        "sha256": actual_sha,
        "size": size_bytes,
    })))
}

#[derive(Deserialize)]
pub struct VerifyServerBody {
    pub server: String,
}

/// `POST /api/blossom/verify_server` -- add-time verification for a user-nominated Blossom
/// server (AD-101 M8/Phase 6). JWT-authed (not Blossom kind-24242): this is a settings-time
/// diagnostic, not a Blossom protocol operation, so it uses the same auth as the rest of the
/// account/settings API.
///
/// Runs the check from *our* infrastructure, not the browser's -- a client-side ping proves the
/// wrong thing, since the network path that matters is the one `PUT /media/mirror` will actually
/// use later. SSRF-guarded with the same host/IP check as the mirror endpoint, since this is
/// also an outbound request to a URL an ordinary, unvetted user supplied.
///
/// Scoped to a BUD-06 `HEAD /upload` preflight reachability check, not a full upload+mirror
/// rehearsal -- the latter would need either a synthetic self-conversation (this platform's
/// `conversations` table has no concept of one) or a second, non-persisting variant of the
/// mirror-fetch path, for meaningfully more surface than this endpoint's actual job (proving the
/// server exists, resolves safely, and answers Blossom's own preflight route) requires. A fuller
/// rehearsal is a reasonable follow-up if a nominated server starts failing real uploads despite
/// passing this check.
///
/// The preflight request carries no Blossom auth token -- confirmed live against
/// `blossom.primal.net`, a real server that answers `HEAD /upload` with `401` when
/// unauthenticated. We structurally cannot sign one on the user's behalf (private keys never
/// leave the client, house policy), so `401`/`403` are treated as a *pass*: either one proves
/// the server exists, runs Blossom-like software, and recognizes the `/upload` route -- it only
/// couldn't check a signature we didn't send. Only a genuinely broken/absent route (404, 5xx) or
/// an unreachable host fails this check.
pub async fn verify_nominated_server(
    _claims: Claims,
    body: web::Json<VerifyServerBody>,
) -> Result<HttpResponse, ApiError> {
    let server = body.server.trim().trim_end_matches('/').to_string();
    let target = url::Url::parse(&server)
        .map_err(|_| ApiError::BadRequest("That doesn't look like a valid URL".into()))?;

    if target.scheme() != "https" {
        return Err(ApiError::BadRequest(
            "Nominated servers must use HTTPS".into(),
        ));
    }

    let vetted_addrs = assert_safe_mirror_target(&target).await?;

    let client = pinned_client_builder(&target, &vetted_addrs)
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| ApiError::Internal(format!("Failed to build verification client: {e}")))?;

    let upload_url = format!("{server}/upload");
    let response = client
        .head(&upload_url)
        .header("X-Content-Length", "1024")
        .send()
        .await
        .map_err(|e| {
            warn!(error = ?e, url = %upload_url, "[blossom] nominated server preflight unreachable");
            ApiError::BadRequest(
                "Could not reach that server's upload endpoint".into(),
            )
        })?;

    let status = response.status();
    let acceptable = status.is_success()
        || status == reqwest::StatusCode::UNAUTHORIZED
        || status == reqwest::StatusCode::FORBIDDEN;
    if !acceptable {
        return Err(ApiError::BadRequest(format!(
            "That server rejected the preflight check (status {status})"
        )));
    }

    Ok(HttpResponse::Ok().json(serde_json::json!({ "ok": true })))
}

/// Client that connects only to the addresses `assert_safe_mirror_target` already vetted.
/// Without the pin, reqwest resolves the hostname again at connect time, and a DNS answer that
/// flips from a public to an internal address between the check and the fetch (rebinding)
/// defeats the guard.
fn pinned_client_builder(
    target: &url::Url,
    vetted: &[std::net::SocketAddr],
) -> reqwest::ClientBuilder {
    let builder = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none());
    match target.host_str() {
        Some(host) => builder.resolve_to_addrs(host, vetted),
        None => builder,
    }
}

/// Resolves `url`'s host via DNS and rejects loopback/link-local/private/unspecified/multicast
/// addresses. Checked against the *resolved* IP, not the hostname string, so `localhost`,
/// `127.0.0.1`, a bare private IP, or a hostname that merely resolves to one are all caught the
/// same way. Combined with refusing all redirects (see caller), this is what makes fetching a
/// user-supplied URL safe to do from our own infrastructure.
async fn assert_safe_mirror_target(url: &url::Url) -> Result<Vec<std::net::SocketAddr>, ApiError> {
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(ApiError::BadRequest(
            "Mirror target must be http or https".into(),
        ));
    }

    let host = url
        .host_str()
        .ok_or_else(|| ApiError::BadRequest("Mirror target has no host".into()))?;
    let port = url.port_or_known_default().unwrap_or(443);

    let addrs = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| ApiError::BadRequest("Could not resolve mirror target host".into()))?;

    let mut vetted = Vec::new();
    for addr in addrs {
        if is_disallowed_ip(&addr.ip()) {
            return Err(ApiError::BadRequest(
                "Mirror target resolves to a disallowed address".into(),
            ));
        }
        vetted.push(addr);
    }

    if vetted.is_empty() {
        return Err(ApiError::BadRequest(
            "Mirror target host did not resolve".into(),
        ));
    }

    Ok(vetted)
}

fn is_disallowed_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => is_disallowed_v4(v4),
        std::net::IpAddr::V6(v6) => {
            // `::ffff:127.0.0.1` reaches the IPv4 loopback through a dual-stack socket, so it
            // has to be judged by the IPv4 rules, not slip past as an unrecognised v6 address.
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_disallowed_v4(&v4);
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00 // unique local, fc00::/7
                || (v6.segments()[0] & 0xffc0) == 0xfe80 // link-local, fe80::/10
        }
    }
}

fn is_disallowed_v4(v4: &std::net::Ipv4Addr) -> bool {
    let o = v4.octets();
    v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_unspecified()
        || v4.is_multicast()
        || v4.is_broadcast()
        || (o[0] == 100 && (o[1] & 0xc0) == 64) // carrier-grade NAT, 100.64.0.0/10
}

#[cfg(test)]
mod tests {
    use super::{forwarded_prefix, is_disallowed_ip};
    use std::net::IpAddr;

    #[test]
    fn disallowed_ip_blocks_ipv4_mapped_and_shared_space() {
        for blocked in [
            "127.0.0.1",
            "10.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "100.127.255.254",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:100.64.0.1",
            "::1",
            "fd00::1",
        ] {
            let ip: IpAddr = blocked.parse().unwrap();
            assert!(is_disallowed_ip(&ip), "should block {blocked}");
        }
        for allowed in ["8.8.8.8", "100.63.255.255", "100.128.0.1", "::ffff:8.8.8.8"] {
            let ip: IpAddr = allowed.parse().unwrap();
            assert!(!is_disallowed_ip(&ip), "should allow {allowed}");
        }
    }

    #[test]
    fn forwarded_prefix_accepts_plain_paths_only() {
        assert_eq!(forwarded_prefix(None), "");
        assert_eq!(forwarded_prefix(Some("/backend")), "/backend");
        assert_eq!(forwarded_prefix(Some("/backend/")), "/backend");
        assert_eq!(forwarded_prefix(Some("/a/b-c_d")), "/a/b-c_d");
        for bad in [
            "",
            "/",
            "backend",
            "//evil.example",
            "/../x",
            "/a b",
            "/a?x=1",
            "https://x",
        ] {
            assert_eq!(forwarded_prefix(Some(bad)), "", "should reject {bad:?}");
        }
    }
}
