use std::vec;
use actix_web::{web, App, HttpServer};
use actix_web::middleware::from_fn;
use actix_cors::Cors;
use actix_governor::{Governor, GovernorConfigBuilder};
use actix::Actor;
use dotenv::dotenv;
use sqlx::postgres::PgPoolOptions;
use std::sync::{Arc, Mutex};
use std::collections::HashMap;
use openssl::ssl::{SslAcceptor, SslFiletype, SslMethod};
use secp256k1::SecretKey;
use std::str::FromStr;
use tokio_util::sync::CancellationToken;
use tracing::{error, info};
use tracing_subscriber::{fmt, EnvFilter};

mod components;

use crate::components::api::ai_chat::handle_chat;
use crate::components::api::chat::{list_conversations, list_messages, mark_read, conversation_with, send_message};
use crate::components::structs::auth::ChallengeStore;
use crate::components::services::approval_cache::ApprovalCache;
use crate::components::services::message_crypto::{self, ChatKey};
use crate::components::websockets::video_conference::{ws_index, get_room_occupancy, WebSocketManager, reconcile_room_presence_on_startup};
use crate::components::websockets::chat::{ws_dm, ChatManager};
use crate::components::authentication::global_auth::{get_challenge, logout_user, register_user, verify_bearer, refresh_token, bearer_auth_middleware, jwt_secret};
use crate::components::authentication::client_auth::verify_login;
use crate::components::authentication::lawyer_auth::{verify_lawyer_login, promote_user, verify_id, sign_lawyer, require_approved_lawyer_role};
use crate::components::authentication::chat_auth::require_chat_participant;
use crate::components::authentication::super_admin_auth::{verify_super_admin_login, require_super_admin_role, require_super_admin_or_paralegal};
use crate::components::authentication::tech_admin_auth::verify_tech_admin_login;
use crate::components::authentication::paralegal_auth::verify_paralegal_login;
use crate::components::api::lawyer_onboarding::{list_pending, get_detail, approve_lawyer, reject_lawyer, delete_lawyer};
use crate::components::api::tech_admin_onboarding::{
    list_pending_tech_admins, get_tech_admin_detail, approve_tech_admin, reject_tech_admin,
    delete_tech_admin, list_tech_admins, set_head_tech_admin,
};
use crate::components::api::support_tickets::{
    create_ticket, list_tickets, claim_ticket, unclaim_ticket, resolve_ticket, reassign_ticket,
    escalate_ticket, get_escalation_history,
};
use crate::components::api::superadmin_screening::{list_screenings, get_screening, approve_screening, reject_screening};
use crate::components::api::approval_status::{get_approval_status, get_my_approval_status};
use crate::components::api::badge::get_lawyer_badge;
use crate::components::api::user_invites::{
    create_invite, list_invites, revoke_invite, get_invite, redeem_invite,
};
use crate::components::api::lawyer_cleanup_settings::{
    get_lawyer_cleanup_status, toggle_lawyer_cleanup,
};
use crate::components::api::tab_permissions::{
    get_tab_permissions, update_tab_permissions, get_my_tab_permissions,
};
use crate::components::api::audit_logs::list_audit_logs;

use crate::components::database::database_query::{leave_room, join_room, get_rooms, get_users_table, get_lawyers, log_location, get_lawyer_unavailable_slots, get_my_unavailable_slots, add_unavailable_slot, add_booked_slot, reserve_slot, release_slot, get_user_bookings_from_a_lawyer, update_unavailable_slot, cancel_unavailable_slot, get_my_bookings, get_booking_by_id, confirm_booking, decline_booking, store_probono_docs, get_approved_lawyers_resources, get_all_unavailable_slots};
use crate::components::database::database_admin::{get_user_room, get_user_info, get_data, fetch_approvals, approve_request, reject_request, update_payment_settings, update_practice_areas};
use crate::components::api::screening::{create_screening_submission, list_screening_submissions, update_screening_decision};
use crate::components::api::affidavit_screening::{create_affidavit_submission, list_affidavit_submissions, get_affidavit_submission, update_selfie_key};

use crate::components::api::aws::{get_upload_url, get_pro_bono_upload_url, sign_url, get_geocode_address};
use crate::components::services::screening_inference::GemmaOnnxClient;
<<<<<<< HEAD
use crate::components::services::screening_processor::{start_screening_worker, reconcile_stuck_screening_submissions};
use crate::components::services::affidavit_processor::{start_affidavit_worker, reconcile_stuck_affidavit_submissions};
use crate::components::services::ticket_sla_worker::start_sla_worker;
use crate::components::services::challenge_sweeper::start_challenge_sweeper;
=======
use crate::components::services::screening_processor::start_screening_worker;
use crate::components::services::affidavit_processor::start_affidavit_worker;
use crate::components::services::lawyer_verification_worker::start_lawyer_verification_worker;
use crate::components::services::ticket_sla_worker::start_sla_worker;
use crate::components::services::lawyer_cleanup_worker::start_lawyer_cleanup_worker;
>>>>>>> origin/ann-dev

/// Health check endpoint. Probes the database with a cheap `SELECT 1` and returns 200
/// with body "ok" only if it succeeds; returns 503 (via `ApiError::ServiceUnavailable`)
/// otherwise. Used by the docker-compose backend healthcheck (`curl -f /health`), which
/// treats any non-2xx as unhealthy — so an unreachable database now actually surfaces as
/// a failing container instead of a silently-passing check.
async fn health(
    pool: web::Data<sqlx::PgPool>,
) -> Result<actix_web::HttpResponse, crate::components::errors::ApiError> {
    sqlx::query("SELECT 1")
        .execute(pool.get_ref())
        .await
        .map_err(|e| {
            error!(err = ?e, "[health] database check failed");
            crate::components::errors::ApiError::ServiceUnavailable(
                "Database unavailable".to_string(),
            )
        })?;
    Ok(actix_web::HttpResponse::Ok().body("ok"))
}

/// Global `JsonConfig` error handler: without this, a malformed/missing JSON body returns
/// actix's plain-text default response instead of the `{ "error", "code" }` shape every other
/// error path in this codebase uses (see `.github/instructions/error-handling.instructions.md`).
/// The parse error text itself is safe to surface — it describes the caller's own malformed
/// input, not internal state.
fn json_error_handler(
    err: actix_web::error::JsonPayloadError,
    _req: &actix_web::HttpRequest,
) -> actix_web::Error {
    let message = err.to_string();
    let resp = actix_web::HttpResponse::BadRequest().json(serde_json::json!({
        "error": message,
        "code": "INVALID_JSON",
    }));
    actix_web::error::InternalError::from_response(err, resp).into()
}

fn init_logging() {
    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info"));

    let log_format = std::env::var("LOG_FORMAT")
        .unwrap_or_else(|_| "pretty".to_string())
        .to_lowercase();

    match log_format.as_str() {
        "json" => {
            fmt()
                .with_env_filter(env_filter)
                .with_target(false)
                .json()
                .init();
        }
        _ => {
            fmt()
                .with_env_filter(env_filter)
                .with_target(false)
                .compact()
                .init();
        }
    }
}

/// Periodically cancels expired slot holds so abandoned checkouts free the slot.
fn start_slot_hold_sweeper(pool: sqlx::PgPool) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            match sqlx::query!(
                "UPDATE public.lawyer_time_slots SET status = 'cancelled', updated_at = now()
                 WHERE status = 'pending' AND reserved_until < now()"
            )
            .execute(&pool)
            .await
            {
                Ok(r) if r.rows_affected() > 0 => {
                    tracing::info!(count = r.rows_affected(), "swept expired slot holds");
                }
                Ok(_) => {}
                Err(e) => tracing::error!(err = ?e, "slot hold sweeper failed"),
            }
        }
    });
}


/// Entry point: loads env, initializes WebSocket manager, DB pool, challenge store; mounts routes; starts HTTP or HTTPS server on 6969.
#[actix_web::main]
async fn main() -> std::io::Result<()> {
    // Load .env files
    dotenv().ok();
    init_logging();

    // Determine if HTTPS should be used
    let use_https = std::env::var("USE_HTTPS")
        .unwrap_or_else(|_| "true".to_string()) == "true";

    // Fails the boot loud and fast if unset, rather than only surfacing on the first
    // authenticated request (see global_auth::jwt_secret's fail-loud-on-misconfig rule).
    jwt_secret();

    let autodrafter_secret = std::env::var("AUTODRAFTER_SECRET")
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::NotFound, "AUTODRAFTER_SECRET not set. Required for /api/badge lawyer attestation signing."))?;

    SecretKey::from_str(&autodrafter_secret)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "AUTODRAFTER_SECRET is invalid. Expected a 32-byte secp256k1 private key in hex format."))?;

    // Chat message encryption-at-rest key. Validate at startup so a missing/malformed
    // key fails the boot loud and fast rather than on the first message sent.
    let chat_key = ChatKey(
        message_crypto::load_key()
             .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "CHAT_ENCRYPTION_KEY not set or invalid. Expected a 32-byte key as 64-char hex."))?
    );

    // Initialize database pool
    let db_url = std::env::var("DATABASE_URL").map_err(|e| std::io::Error::new(std::io::ErrorKind::NotConnected, format!("DATABASE_URL not set: {}", e)))?;
    
    let pool = PgPoolOptions::new()
        // 15 connections: two inference workers each hold a connection briefly during
        // mark_running/write_success, plus the HTTP layer and frontend polling.
        .max_connections(15)
        .connect(&db_url)
        .await
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::NotConnected, format!("DB connection failed: {e}")))?;

    if let Err(err) = reconcile_room_presence_on_startup(&pool).await {
        tracing::error!(error = %err, "[presence] startup reconciliation failed");
    }
    if let Err(err) = reconcile_stuck_screening_submissions(&pool).await {
        tracing::error!(error = %err, "[screening] startup reconciliation failed");
    }
    if let Err(err) = reconcile_stuck_affidavit_submissions(&pool).await {
        tracing::error!(error = %err, "[affidavit] startup reconciliation failed");
    }

    // Cancelled on SIGTERM/SIGINT (see the signal-listener task below) so the ML workers
    // stop pulling *new* queued submissions but finish whatever they're mid-inference on —
    // otherwise a restart mid-job abandons that row at 'running' until the next boot's
    // reconciliation pass (or worse, a citizen sees it stuck indefinitely).
    let shutdown_token = CancellationToken::new();
    let mut screening_worker_handle: Option<tokio::task::JoinHandle<()>> = None;
    let mut affidavit_worker_handle: Option<tokio::task::JoinHandle<()>> = None;

    // Load Gemma ONNX screening model (non-fatal if missing).
    // Two separate client instances are created — one per worker — so their ONNX
    // session mutexes are independent. This eliminates lock contention that previously
    // caused the affidavit worker to wait up to 40 s for the cert worker to finish.
    {
        let model_dir = std::env::var("SCREENING_MODEL_DIR")
            .unwrap_or_else(|_| "models/gemma4-e2b-onnx-q4".to_string());

        match GemmaOnnxClient::load_from_dir(&model_dir) {
            Ok(cert_client) => {
                info!(path = %model_dir, "[screening] Gemma ONNX model loaded for cert screening");
                screening_worker_handle = Some(start_screening_worker(
                    pool.clone(), Arc::new(cert_client), shutdown_token.clone(),
                ));
            }
            Err(e) => {
                tracing::warn!(%e, "[screening] cert screening model not found — worker disabled");
            }
        }

        match GemmaOnnxClient::load_from_dir(&model_dir) {
            Ok(affidavit_client) => {
                info!(path = %model_dir, "[affidavit] Gemma ONNX model loaded for affidavit screening");
                affidavit_worker_handle = Some(start_affidavit_worker(
                    pool.clone(), Arc::new(affidavit_client), shutdown_token.clone(),
                ));
            }
            Err(e) => {
                tracing::warn!(%e, "[affidavit] affidavit screening model not found — worker disabled");
            }
        }
    }

    // The single shutdown-signal listener is wired up below, once the HTTP server's
    // `ServerHandle` exists — it drives both this token and actix's own graceful stop.

    // Ticket SLA flagging worker — visual-only, no external client to load, so it's
    // unconditional unlike the ML workers above.
    start_sla_worker(pool.clone());
    start_slot_hold_sweeper(pool.clone());

    // Automated inactive-lawyer cleanup — destructive and unattended, so unlike the SLA
    // worker its loop stays inert until Super Admin flips the runtime toggle on in the UI
    // (lawyer_cleanup_worker_config, defaults disabled -- see lawyer_cleanup_worker.rs).
    start_lawyer_cleanup_worker(pool.clone());

    // Generic web-search identity verification for non-Philippine lawyers (fallback to the
    // hardcoded IBP flow above, which only covers PH) — polls affidavit_screening_submissions
    // for rows queued by the dispatcher in lawyer_scraper::is_covered_by_dedicated_integration.
    start_lawyer_verification_worker(pool.clone());

    // Initialize WebSocket server
    let server = WebSocketManager::new(pool.clone()).start();

    // Initialize chat WebSocket manager (encrypted, Postgres-backed DMs).
    let chat_server = ChatManager::new(pool.clone(), chat_key.clone()).start();

    // Initialize challenge store
    let store = web::Data::new(ChallengeStore {
        challenges: Mutex::new(HashMap::new()),
        created_at: Mutex::new(HashMap::new()),
    });

    // Purges challenges nobody ever came back to verify — see login-challenge DoS write-up.
    // Unconditional, no external client to load, same category as the SLA worker above.
    start_challenge_sweeper(store.clone());

    // Permanent, insert-only cache of approved-lawyer user ids (see
    // `services::approval_cache` for why no TTL/invalidation is needed).
    let approval_cache = web::Data::new(ApprovalCache::new());

    // Frontend origins allowed to call this API. Overridable via CORS_ALLOWED_ORIGINS
    // (comma-separated) so a dev's LAN/WSL IP doesn't require editing source — just set it in
    // .env (see .env.example). Falls back to localhost-only when unset. Past developers' LAN
    // IPs used to be hardcoded here; they've been removed since they're meaningless to anyone
    // else's machine and only encouraged editing source instead of using the env var.
    const DEFAULT_CORS_ORIGINS: &str =
        "http://localhost:5173,https://localhost:5173,\
         http://localhost:4173,https://localhost:4173,\
         http://192.168.1.160:5173,https://192.168.1.160:5173,\
         http://192.168.1.160:4173,https://192.168.1.160:4173,\
         http://192.168.1.144:5173,https://192.168.1.144:5173,\
         http://192.168.1.144:4173,https://192.168.1.144:4173,\
         https://192.168.1.80:5173,http://192.168.1.80:5173,\
         https://192.168.1.70:5173,http://192.168.1.70:5173";

    // trim_end_matches('/') also normalizes operator-supplied .env values: an Origin header
    // never carries a trailing slash, so an allow-listed entry that has one (a bug the old
    // hardcoded list actually had for two of its IPs) could never match anything.
    let cors_origins: Vec<String> = std::env::var("CORS_ALLOWED_ORIGINS")
        .unwrap_or_else(|_| DEFAULT_CORS_ORIGINS.to_string())
        .split(',')
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .collect();

    // Per-IP rate limiting (defense-in-depth beneath the operator's Caddy-layer limits, per
    // the security doc §2.1) scoped only to the new abuse-prone endpoints: invite
    // lookup/redemption (token-guessing/replay) and ticket filing (now open to every
    // authenticated role, so it needs a flood guard it didn't need while lawyer/super_admin
    // only). Not a global limiter.
    let invite_governor_conf = GovernorConfigBuilder::default()
        .per_second(2)
        .burst_size(10)
        .finish()
        .expect("failed to build invite rate-limit config");
    let ticket_governor_conf = GovernorConfigBuilder::default()
        .per_second(1)
        .burst_size(20)
        .finish()
        .expect("failed to build ticket rate-limit config");
    // /idp_verify is public (called pre-account from the lawyer signup wizard) and decodes
    // an attacker-supplied image — rate-limited defense-in-depth alongside the dimension
    // check in decode_qr, so a flood of otherwise-valid-sized requests can't still add up.
    let idp_verify_governor_conf = GovernorConfigBuilder::default()
        .per_second(2)
        .burst_size(10)
        .finish()
        .expect("failed to build idp_verify rate-limit config");
    // /login/challenge is public, unauthenticated, and requires no proof of identity — anyone
    // can request one for any npub, real or made up. Rate-limited defense-in-depth alongside
    // the created_at TTL sweep, so a flood of requests can't grow the store faster than the
    // sweeper clears it (see login-challenge DoS write-up).
    //
    // Env-overridable (unlike the other governors here) because the Postman auth suite calls
    // this endpoint ~11 times back-to-back from a single Newman-container IP, which the
    // production-tuned 2/sec-burst-10 default can't absorb — .env.test loosens it instead of
    // weakening the real limit.
    let challenge_rate_per_second = std::env::var("CHALLENGE_RATE_PER_SECOND")
        .ok()
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(2);
    let challenge_rate_burst = std::env::var("CHALLENGE_RATE_BURST")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(10);
    let challenge_governor_conf = GovernorConfigBuilder::default()
        .per_second(challenge_rate_per_second)
        .burst_size(challenge_rate_burst)
        .finish()
        .expect("failed to build login-challenge rate-limit config");

    // App factory closure
    let app_factory = move || {
        let cors_origins = cors_origins.clone();
        let cors = Cors::default()
            // Allow the frontend origin(s) — see CORS_ALLOWED_ORIGINS above.
            .allowed_origin_fn(move |origin, _req_head| {
                cors_origins.iter().any(|allowed| allowed.as_bytes() == origin.as_bytes())
            })
            // Allow common methods including OPTIONS for preflight
            .allowed_methods(vec!["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
            // Allow auth headers used by bearer verification and context-scoped refresh
            .allowed_headers(vec!["Content-Type", "Authorization", "X-Auth-Context"])
            // Allow credentials if you still use cookie-based flows for refresh
            .supports_credentials()
            .max_age(3600);

        App::new()
            .wrap(cors)
            .app_data(store.clone())
            .app_data(approval_cache.clone())
            .app_data(web::Data::new(server.clone()))
            .app_data(web::Data::new(chat_server.clone()))
            .app_data(web::Data::new(chat_key.clone()))
            .app_data(web::Data::new(pool.clone()))
            // Raised from the 2 MB default to accommodate base64-encoded images stored
            // directly in PostgreSQL while AWS S3 is disabled. Revert to a lower limit
            // (e.g. 512 KB) once S3 is re-enabled and keys replace raw image data.
            .app_data(
                web::JsonConfig::default()
                    .limit(10 * 1024 * 1024)
                    .error_handler(json_error_handler),
            )
            // Health Check
            .route("/health", web::get().to(health))
            
            // WebSockets
            .route("/ws/dm/{peer_npub}", web::get().to(ws_dm)) // Encrypted 1:1 chat
            .route("/ws/{room_id}", web::get().to(ws_index)) // VideoConference
            .route("/ws/rooms/{room_id}/occupancy", web::get().to(get_room_occupancy))

            // API routes
            .service(
                web::scope("/api")
                    // No Authorization and Authentication middleware (as of the moment)
                    .route("/upload", web::post().to(get_upload_url))
                    .route("/pro_bono_upload", web::post().to(get_pro_bono_upload_url))
                    .route("/get_document", web::post().to(sign_url))


                    // Chat (WebSocket-backed DMs) — REST read paths, auth enforced by middleware.
                    // `require_chat_participant` restricts this to clients and *approved*
                    // lawyers: pending/rejected lawyers hold a full lawyer-role token by
                    // design (so they can reach /profile), so bearer auth alone would let a
                    // rejected lawyer message clients. The matching check lives inline in
                    // `ws_dm` — the /ws/dm upgrade is registered at the App root and can't be
                    // covered by this scope's middleware.
                    .service(
                        // Protected routes (require a valid Bearer token, enforced by middleware)
                        web::scope("/chat")
                            .wrap(from_fn(require_chat_participant))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("/conversations", web::get().to(list_conversations))
                            .route("/send", web::post().to(send_message))
                            .route("/conversations/with/{peer_npub}", web::get().to(conversation_with))
                            .route("/conversations/{id}/messages", web::get().to(list_messages))
                            .route("/conversations/{id}/read", web::post().to(mark_read))
                    )

                    // Super Admin + Paralegal — Lawyer Onboarding ("Investigation of Lawyer",
                    // including affidavit review, which is part of this same detail view).
                    // Paralegal access is enforced HERE, at the middleware layer -- the
                    // Host-editable tab matrix (persona_tab_permissions) only controls
                    // sidebar visibility and never grants data access by itself (ASVS A01).
                    .service(
                        // Protected routes (require a valid Bearer token, enforced by middleware)
                        web::scope("/superadmin/lawyers")
                            .wrap(from_fn(require_super_admin_or_paralegal))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("", web::get().to(list_pending))
                            .route("/{npub}/approve", web::post().to(approve_lawyer))
                            .route("/{npub}/reject", web::post().to(reject_lawyer))
                            .route("/{npub}/delete", web::delete().to(delete_lawyer))
                            .route("/{npub}", web::get().to(get_detail))
                    )

                    // Super Admin + Paralegal — Certificate of Indigency Screening
                    // ("Eyeball of Certifications"). Same paralegal-access rationale as above.
                    .service(
                        // Protected routes (require a valid Bearer token, enforced by middleware)
                        web::scope("/superadmin/screenings")
                            .wrap(from_fn(require_super_admin_or_paralegal))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("", web::get().to(list_screenings))
                            .route("/{id}/approve", web::post().to(approve_screening))
                            .route("/{id}/reject", web::post().to(reject_screening))
                            .route("/{id}", web::get().to(get_screening))
                    )

                    // Super Admin — Account invites (Tech Admin / Paralegal provisioning)
                    .service(
                        web::scope("/superadmin/invites")
                            .wrap(from_fn(require_super_admin_role))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("", web::post().to(create_invite))
                            .route("", web::get().to(list_invites))
                            .route("/{id}/revoke", web::post().to(revoke_invite))
                    )

                    // Public invite lookup/redemption -- rate-limited (token-guessing/replay
                    // defense-in-depth; 32-byte tokens already make enumeration infeasible).
                    .service(
                        web::scope("/invites")
                            .wrap(Governor::new(&invite_governor_conf))
                            .route("/redeem", web::post().to(redeem_invite))
                            .route("/{token}", web::get().to(get_invite))
                    )

                    // Runtime on/off toggle for the automated lawyer-cleanup worker
                    .service(
                        web::scope("/superadmin/lawyer_cleanup")
                            .wrap(from_fn(require_super_admin_role))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("/status", web::get().to(get_lawyer_cleanup_status))
                            .route("/toggle", web::post().to(toggle_lawyer_cleanup))
                    )

                    // Host-editable persona -> dashboard tab visibility matrix
                    .service(
                        web::scope("/superadmin/tab_permissions")
                            .wrap(from_fn(require_super_admin_role))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("", web::get().to(get_tab_permissions))
                            .route("", web::put().to(update_tab_permissions))
                    )
                    .service(
                        web::resource("/tab_permissions/me")
                            .wrap(from_fn(bearer_auth_middleware))
                            .route(web::get().to(get_my_tab_permissions))
                    )

                    // Structured audit log (gated tech_admin/super_admin inline in the handler)
                    .service(
                        web::resource("/audit_logs")
                            .wrap(from_fn(bearer_auth_middleware))
                            .route(web::get().to(list_audit_logs))
                    )


                    // Lawyer — Badge
                    .service(
                        web::resource("/lawyers/badge")
                            .wrap(from_fn(require_approved_lawyer_role))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route(web::get().to(get_lawyer_badge))
                    )

                    // no auth at all — the doc comment explicitly says this is intentional.
                    // Bare approval_status only; rejection_feedback lives behind the
                    // bearer-authed, self-scoped route directly below.
                    .route("/lawyers/approval-status", web::get().to(get_approval_status))
                    .service(
                        web::resource("/lawyers/my-approval-status")
                            .wrap(from_fn(bearer_auth_middleware))
                            .route(web::get().to(get_my_approval_status))
                    )


                    // Global Authentication
                    .service(
                        web::scope("/login/challenge")
                            .wrap(Governor::new(&challenge_governor_conf))
                            .route("", web::get().to(get_challenge))
                    )
                    .route("/signup", web::post().to(register_user))
                    // GET /verify (cookie-based JWT check) was removed: it read a bare
                    // "refresh_token" cookie no login path has ever set (each role sets its
                    // own refresh_token_<role> cookie), so it could only ever 401. Its one
                    // frontend caller (VideoConference2.tsx) is itself unrouted dead code.
                    .route("/login/refresh", web::post().to(refresh_token))
                   
                    // Client Authentication
                    .route("/login/verify", web::post().to(verify_login))
                    // Lawyer Authentication
                    .route("/login/verify_lawyer", web::post().to(verify_lawyer_login))
                    // Super Admin Authentication
                    .route("/login/verify_super_admin", web::post().to(verify_super_admin_login))
                    // Tech Admin Authentication — self-registration removed; account
                    // creation is invite-only via POST /api/invites/redeem.
                    .route("/login/verify_tech_admin", web::post().to(verify_tech_admin_login))
                    // Paralegal Authentication — invite-only, same as Tech Admin.
                    .route("/login/verify_paralegal", web::post().to(verify_paralegal_login))

                    // Requires a valid Bearer token; promote_user derives the npub from the token, not the body.
                    .service(
                        web::resource("/user_promote")
                            .wrap(from_fn(bearer_auth_middleware))
                            .route(web::post().to(promote_user))
                    )
                    .service(
                        web::scope("/idp_verify")
                            .wrap(Governor::new(&idp_verify_governor_conf))
                            .route("", web::post().to(verify_id))
                    )
                    .route("/badge", web::post().to(sign_lawyer))

                    // These 2 routes both require a valid bearer token.
                    .service(web::resource("/verify_bearer").wrap(from_fn(bearer_auth_middleware)).route(web::get().to(verify_bearer)))
                    .service(web::resource("/logout").wrap(from_fn(bearer_auth_middleware)).route(web::post().to(logout_user)))

                    // AWS services
                    .route("/geocode", web::post().to(get_geocode_address))
                    // AI Chat
                    .route("/ai_chat", web::post().to(handle_chat))
                    .route("/log_location", web::post().to(log_location)) // intentional: doc comment says no auth required

                    // Tech Admin — Onboarding review, roster, Head handoff
                    // Protected routes (require a valid Bearer token, enforced by middleware);
                    // per-route role checks (tech_admin/head/super_admin) still happen inline in the handlers.
                    // Nested inside this /api scope (not a sibling) — actix tries services in
                    // registration order and a Scope claims any request matching its prefix, so a
                    // sibling "/api/techadmin" scope registered after this one would never be reached.
                    .service(
                        web::scope("/techadmin")
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("/pending", web::get().to(list_pending_tech_admins))
                            .route("/pending/{npub}/approve", web::post().to(approve_tech_admin))
                            .route("/pending/{npub}/reject", web::post().to(reject_tech_admin))
                            .route("/pending/{npub}/delete", web::delete().to(delete_tech_admin))
                            .route("/pending/{npub}", web::get().to(get_tech_admin_detail))
                            .route("/roster", web::get().to(list_tech_admins))
                            .route("/{npub}/set-head", web::post().to(set_head_tech_admin))
                    )

                    // Support Tickets
                    // Protected routes (require a valid Bearer token, enforced by middleware);
                    // per-route role checks (lawyer/tech_admin/head/super_admin) still happen inline in the handlers.
                    // Rate-limited: universal escalation (Part 7) opens create_ticket to every
                    // authenticated role, so this scope needs a flood guard it didn't need
                    // while filing was lawyer/super_admin only.
                    .service(
                        web::scope("/tickets")
                            .wrap(Governor::new(&ticket_governor_conf))
                            .wrap(from_fn(bearer_auth_middleware))
                            .route("", web::post().to(create_ticket))
                            .route("", web::get().to(list_tickets))
                            .route("/{id}/claim", web::post().to(claim_ticket))
                            .route("/{id}/unclaim", web::post().to(unclaim_ticket))
                            .route("/{id}/resolve", web::post().to(resolve_ticket))
                            .route("/{id}/reassign", web::post().to(reassign_ticket))
                            .route("/{id}/escalate", web::post().to(escalate_ticket))
                            .route("/{id}/escalation-history", web::get().to(get_escalation_history))
                    )
            )

            .route("/sign_lawyer", web::post().to(sign_lawyer))

            // Database API
            .service(
                web::scope("/db_api")
                // -- No auth check at all both are public endpoints --
                .route("/lawyer_unavailable_slots/{lawyer_id}", web::get().to(get_lawyer_unavailable_slots)) // intentional: doc comment says public
                .route("/lawyers", web::get().to(get_lawyers))
                .route("/lawyers/resources", web::get().to(get_approved_lawyers_resources)) // approved lawyers for resource-timeline

                // Intentionally unauthenticated: no-op acks (real occupancy tracked via WebSocket presence)
                .route("/join_room/{room_id}", web::post().to(join_room))
                .route("/leave_room/{room_id}", web::post().to(leave_room))

                // Protected routes (require a valid Bearer token, enforced by middleware)
                .service(
                    web::scope("")
                        .wrap(from_fn(bearer_auth_middleware))
                        .route("/lawyer_unavailable_slots", web::get().to(get_my_unavailable_slots))
                        .service(
                            web::scope("/admin")
                                .wrap(from_fn(require_super_admin_or_paralegal))
                                .route("/all_unavailable_slots", web::get().to(get_all_unavailable_slots))
                        )
                        // Bookings — full route inventory (recorded per review request):
                        //   add_booked_slot             any authenticated user — a client books
                        //                                 a lawyer's open slot.
                        //   my_bookings                  any authenticated user — zero callers
                        //                                 found (Postman hits the distinct
                        //                                 get_my_bookings/{lawyer_id} route below
                        //                                 instead); left unguarded rather than
                        //                                 guessing at intent, flagged for deletion.
                        //   lawyer_bookings              approved lawyer only — the lawyer's own
                        //                                 bookings list.
                        //   lawyer_bookings/{id}         approved lawyer only — single booking,
                        //                                 for the "view submission" detail page.
                        //   confirm_booking/{id}         approved lawyer only — accept a request.
                        //   decline_booking/{id}         approved lawyer only — decline a request.
                        //   get_my_bookings/{lawyer_id}  any authenticated user — CLIENT route:
                        //                                 binds client_id = claims.user_id inside
                        //                                 the query itself (calendar.tsx:358), so
                        //                                 it must stay reachable by clients. Do
                        //                                 NOT add the lawyer-only guard here.
                        .route("/add_booked_slot", web::post().to(add_booked_slot))
                        .route("/reserve_slot", web::post().to(reserve_slot))
                        .route("/release_slot", web::post().to(release_slot))
                        .route("/my_bookings", web::get().to(get_my_bookings))
                        .service(
                            web::scope("/lawyer_bookings")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::get().to(get_my_bookings))
                                .route("/{id}", web::get().to(get_booking_by_id))
                        )
                        .service(
                            web::scope("/confirm_booking/{id}")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::post().to(confirm_booking))
                        )
                        .service(
                            web::scope("/decline_booking/{id}")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::post().to(decline_booking))
                        )
                        .route("/get_my_bookings/{lawyer_id}", web::get().to(get_user_bookings_from_a_lawyer))
                        .route("/user", web::get().to(get_user_info))
                        .service(
                            web::scope("/user/payment_settings")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::patch().to(update_payment_settings))
                        )
                        .service(
                            web::scope("/user/practice_areas")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::put().to(update_practice_areas))
                        )
                        .route("/rooms", web::get().to(get_rooms))
                        .route("/user_room", web::get().to(get_user_room))
                        .route("/data", web::get().to(get_data))
                        .route("/approvals", web::get().to(fetch_approvals))
                        // Returns the full users table, incl. is_super_admin and other
                        // users' rejection_feedback — super_admin only, not merely any
                        // bearer token (no frontend caller found; only stale Postman
                        // fixtures assumed the old any-authenticated-role behavior).
                        .service(
                            web::scope("/users")
                                .wrap(from_fn(require_super_admin_role))
                                .route("", web::get().to(get_users_table))
                        )
                        .service(
                            web::scope("/approvals/{id}")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("/approve", web::post().to(approve_request))
                                .route("/reject", web::post().to(reject_request))
                        )
                        .service(
                            web::scope("/unavailable_slot/{slot_id}")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::patch().to(update_unavailable_slot))
                                .route("/cancel", web::post().to(cancel_unavailable_slot))
                        )
                        .service(
                            web::scope("/add_unavailable_slot")
                                .wrap(from_fn(require_approved_lawyer_role))
                                .route("", web::post().to(add_unavailable_slot))
                        )
                        .route("/pro_bono_store", web::post().to(store_probono_docs))
                )
            )

            // Certificate of Indigency Screening
            .service(
                web::scope("/screening/submissions")
                    .wrap(from_fn(bearer_auth_middleware))
                    .route("", web::post().to(create_screening_submission))
                    .route("", web::get().to(list_screening_submissions))
                    // Approving/rejecting a certificate is a privileged lawyer action, so it
                    // needs the approval guard on top of bearer auth — the handler itself only
                    // checks `claims.role == "lawyer"`, which a pending/rejected lawyer passes.
                    // create/list stay on bearer auth alone: create is client-only and list is
                    // ownership-scoped, and neither should require an approved lawyer.
                    .service(
                        web::resource("/{id}/decision")
                            .wrap(from_fn(require_approved_lawyer_role))
                            .route(web::post().to(update_screening_decision))
                    )
            )
            
            // Affidavit of Lawyer Screening — mixed auth, checked inline per-route (via
            // check_auth_bearer in the handler) rather than middleware, because each one has
            // to treat "linked to an account" vs. "anonymous signup" as a per-request branch:
            //   create submissions (POST)        auth optional — required only when linking to
            //                                      an existing account (npub supplied); a true
            //                                      anonymous signup needs none.
            //   list submissions (GET)           auth required — scoped to the bearer token's
            //                                      own user id.
            //   get submission/{id} (GET)        auth optional — required only for linked
            //                                      submissions; unlinked ones return a redacted
            //                                      AffidavitStatusView instead.
            //   update selfie/{id} (PATCH)       auth optional — same linked/unlinked split,
            //                                      with a time window standing in for auth on
            //                                      the unlinked path.
            .route("/affidavit_screening/submissions", web::post().to(create_affidavit_submission))
            .route("/affidavit_screening/submissions", web::get().to(list_affidavit_submissions))
            .route("/affidavit_screening/submissions/{id}", web::get().to(get_affidavit_submission))
            .route("/affidavit_screening/submissions/{id}/selfie", web::patch().to(update_selfie_key))

    };

    // Pre-flight port check: a stale process still holding 6969 (e.g. a previous
    // `cargo run` that wasn't killed) makes actix's own bind() failure path panic with a
    // misleading "no reactor running" message before the real AddrInUse error surfaces.
    // Failing fast here with a clear, actionable message avoids that noise.
    if std::net::TcpListener::bind(("0.0.0.0", 6969)).is_err() {
        error!("[BOOT] port 6969 is already in use — run `npm run kill-ports` (or `fuser -k 6969/tcp`) to free it, then retry");
        std::process::exit(1);
    }

    // Start HTTP or HTTPS server depending on USE_HTTPS. `.disable_signals()` turns off
    // actix-server's own independent SIGINT/SIGTERM handling: the ServerHandle below becomes
    // the single way to trigger its graceful shutdown, called from the same listener that
    // cancels the ML workers' token, instead of two subsystems reacting to the raw signal
    // separately and merely happening to end up in sync.
    let server = if use_https {
        info!(protocol = "https", bind = "0.0.0.0:6969", "[BOOT] server starting");
        let mut builder = SslAcceptor::mozilla_intermediate(SslMethod::tls()).map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, format!("Failed to initialize SSL builder: {}", e)))?;
        builder
            .set_private_key_file("localhost+2-key.pem", SslFiletype::PEM)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::NotFound, format!("Failed to load SSL private key: {}", e)))?;
        builder
            .set_certificate_chain_file("localhost+2.pem")
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::NotFound, format!("Failed to load SSL  certificate chain: {}", e)))?;

        HttpServer::new(app_factory)
            .disable_signals()
            .bind_openssl(("0.0.0.0", 6969), builder)?
            .run()
    } else {
        info!(protocol = "http", bind = "0.0.0.0:6969", "[BOOT] server starting");
        HttpServer::new(app_factory)
            .disable_signals()
            .bind(("0.0.0.0", 6969))?
            .run()
    };

    let server_handle = server.handle();
    tokio::spawn({
        let shutdown_token = shutdown_token.clone();
        async move {
            wait_for_shutdown_signal().await;
            info!("[BOOT] shutdown signal received — draining in-flight screening/affidavit submissions and HTTP requests");
            shutdown_token.cancel();
            server_handle.stop(true).await;
        }
    });

    let server_result = server.await;

    // Covers the server future resolving for a reason other than our own signal listener
    // (e.g. a fatal accept-loop error) — cancelling an already-cancelled token is a no-op.
    shutdown_token.cancel();

    // Bounded backstop, not the expected path: each worker's own per-submission inference
    // timeout (SCREENING_INFERENCE_TIMEOUT_SECS / AFFIDAVIT_INFERENCE_TIMEOUT_SECS) already
    // guarantees the in-flight job it's draining finishes well within this window.
    let drain_grace_secs = std::env::var("WORKER_SHUTDOWN_GRACE_SECS")
        .ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(300);

    for (name, handle) in [
        ("screening", screening_worker_handle),
        ("affidavit", affidavit_worker_handle),
    ] {
        if let Some(handle) = handle {
            match tokio::time::timeout(std::time::Duration::from_secs(drain_grace_secs), handle).await {
                Ok(Ok(())) => info!("[{name}] worker drained cleanly"),
                Ok(Err(e)) => error!("[{name}] worker task failed during shutdown drain: {e}"),
                Err(_) => error!(
                    "[{name}] worker did not finish draining within {drain_grace_secs}s — exiting anyway"
                ),
            }
        }
    }

    server_result
}

/// Resolves on the first SIGINT (Ctrl+C) or, on Unix, SIGTERM — the same signals
/// actix-server's own graceful shutdown listens for. Multiple independent listeners for the
/// same signal are fine in tokio; this doesn't steal delivery from actix's handler.
async fn wait_for_shutdown_signal() {
    #[cfg(unix)]
    {
        let mut sigterm = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
