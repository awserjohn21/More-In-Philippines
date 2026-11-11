//! REST endpoints for the WebSocket-backed chat.
//!
//! Live messaging happens over the WebSocket actor (`websockets::chat`); these
//! handlers cover the surrounding read paths: conversation list, paginated
//! history, mark-as-read, and resolving a conversation id for a peer. All are
//! bearer-authed and decrypt content via `services::message_crypto` before it
//! leaves the server. Error responses follow the `{error, code, details}` shape.

use actix::Addr;
use actix_web::{web, HttpResponse};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use tracing::error;

use crate::components::api::chat_gate;
use crate::components::authentication::chat_auth::{
    chat_pair_allowed, chat_party, chat_party_of, resolve_chat_peer, ChatParty,
};
use crate::components::errors::ApiError;
use crate::components::services::message_crypto::{self, ChatKey};
use crate::components::structs::auth::Claims;
use crate::components::websockets::chat::{ChatManager, DeliverMessage};

/// Maximum accepted message body size (bytes); mirrors the WebSocket cap.
const MAX_MESSAGE_LEN: usize = 8 * 1024;

/// Default and maximum number of messages returned by the history endpoint.
const DEFAULT_HISTORY_LIMIT: i64 = 50;
const MAX_HISTORY_LIMIT: i64 = 100;

/// Returns the canonical (lower, higher) ordering used by the `conversations`
/// unique key, so a pair maps to one row regardless of who initiates.
pub fn ordered_pair(u1: i32, u2: i32) -> (i32, i32) {
    if u1 <= u2 {
        (u1, u2)
    } else {
        (u2, u1)
    }
}

/// Looks up (or creates) the 1:1 conversation for two users and returns its id.
/// Shared by the WebSocket upgrade handler and the REST resolve endpoint.
pub async fn get_or_create_conversation(
    pool: &PgPool,
    u1: i32,
    u2: i32,
) -> Result<i64, sqlx::Error> {
    let (a, b) = ordered_pair(u1, u2);
    // DO UPDATE is a no-op that lets RETURNING fire on the conflict path too.
    let rec = sqlx::query!(
        "INSERT INTO conversations (user_a_id, user_b_id)
         VALUES ($1, $2)
         ON CONFLICT (user_a_id, user_b_id)
         DO UPDATE SET user_a_id = conversations.user_a_id
         RETURNING id",
        a,
        b
    )
    .fetch_one(pool)
    .await?;
    Ok(rec.id)
}

/// Confirms `user_id` is one of the two participants of `conversation_id`.
///
/// `pub(crate)` so `api::blossom::list_conversation_attachments` binds membership the same way --
/// a read-only lookup that must never create a conversation as a side effect, which rules out
/// `get_or_create_conversation`/`conversation_with`.
pub(crate) async fn ensure_participant(
    pool: &PgPool,
    conversation_id: i64,
    user_id: i32,
) -> Result<(), ApiError> {
    let row = sqlx::query!(
        "SELECT user_a_id, user_b_id FROM conversations WHERE id = $1",
        conversation_id
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, conversation_id, "[chat] conversation lookup failed");
        ApiError::Db(e)
    })?;

    match row {
        Some(r) if r.user_a_id == user_id || r.user_b_id == user_id => Ok(()),
        Some(_) => Err(ApiError::Forbidden(
            "You are not a participant of this conversation.".to_string(),
        )),
        None => Err(ApiError::NotFound("Conversation not found.".to_string())),
    }
}

/// GET /api/chat/conversations — list the caller's conversations with peer info,
/// last-activity timestamp, unread count, and a decrypted last-message preview.
pub async fn list_conversations(
    claims: Claims,
    pool: web::Data<PgPool>,
    key: web::Data<ChatKey>,
) -> Result<HttpResponse, ApiError> {
    let me = claims.user_id;
    let rows = sqlx::query!(
        r#"
        SELECT
            c.id AS "conversation_id!",
            (CASE WHEN c.user_a_id = $1 THEN c.user_b_id ELSE c.user_a_id END) AS "peer_user_id!",
            u.npub AS "peer_npub!",
            u.profile_pic_url AS "peer_profile_pic?",
            u.deactivated_at IS NULL AS "peer_active!",
            u.role = 'lawyer' AS "peer_is_lawyer_role!",
            aa.approval_status AS "peer_approval_status!",
            u.role = 'host' AS "peer_is_super_admin!",
            u.role IN ('paralegal', 'tech') AS "peer_is_paralegal!",
            c.last_message_at AS "last_message_at?",
            last.sender_user_id AS "last_sender_user_id?",
            last.content_ciphertext AS "last_ciphertext?",
            last.content_nonce AS "last_nonce?",
            last.enc_version AS "last_enc_version?",
            (SELECT COUNT(*) FROM chat_messages m
                WHERE m.conversation_id = c.id
                  AND m.recipient_user_id = $1
                  AND m.read_at IS NULL) AS "unread_count!"
        FROM conversations c
        JOIN users u
            ON u.id = (CASE WHEN c.user_a_id = $1 THEN c.user_b_id ELSE c.user_a_id END)
        JOIN account_approval aa ON aa.user_id = u.id
        LEFT JOIN LATERAL (
            SELECT sender_user_id, content_ciphertext, content_nonce, enc_version
            FROM chat_messages m2
            WHERE m2.conversation_id = c.id
            ORDER BY m2.created_at DESC, m2.id DESC
            LIMIT 1
        ) last ON TRUE
        WHERE c.user_a_id = $1 OR c.user_b_id = $1
        ORDER BY c.last_message_at DESC NULLS LAST
        "#,
        me
    )
    .fetch_all(pool.get_ref())
    .await;

    let rows = rows.map_err(|e| {
        error!(error = ?e, user_id = me, "[chat] failed to list conversations");
        ApiError::Db(e)
    })?;

    let my_party = chat_party(pool.get_ref(), me).await.map_err(|e| {
        error!(error = ?e, user_id = me, "[chat] caller lookup failed");
        ApiError::Db(e)
    })?;

    let silenced = if my_party == Some(ChatParty::Lawyer) {
        chat_gate::silenced_clients(pool.get_ref(), me)
            .await
            .map_err(ApiError::Db)?
    } else {
        Default::default()
    };

    let conversations: Vec<_> = rows
        .into_iter()
        .filter_map(|r| {
            let peer_party = chat_party_of(
                r.peer_active,
                r.peer_is_lawyer_role,
                &r.peer_approval_status,
                r.peer_is_super_admin,
                r.peer_is_paralegal,
            );
            // A client↔client row from before the pair rule stays in the table, but is no
            // longer a conversation either side can use, so it isn't listed.
            if let (Some(mine), Some(theirs)) = (my_party, peer_party) {
                if !chat_pair_allowed(mine, theirs) {
                    return None;
                }
            }
            // Decrypt the preview only when all ciphertext columns are present.
            let last_body = match (r.last_ciphertext, r.last_nonce, r.last_enc_version) {
                (Some(ct), Some(nonce), Some(ver)) => Some(
                    message_crypto::decrypt_message(&key.0, &ct, &nonce, ver)
                        .unwrap_or_else(|_| "[unable to decrypt message]".to_string()),
                ),
                _ => None,
            };
            Some(json!({
                "conversation_id": r.conversation_id,
                "peer_user_id": r.peer_user_id,
                "peer_npub": r.peer_npub,
                "peer_profile_pic": r.peer_profile_pic,
                "peer_is_lawyer": peer_party == Some(ChatParty::Lawyer),
                "last_message_at": r.last_message_at.map(|t| t.to_rfc3339()),
                "last_message_body": last_body,
                "last_message_sender_user_id": r.last_sender_user_id,
                "unread_count": r.unread_count,
                "silenced": silenced.contains(&r.peer_user_id),
            }))
        })
        .collect();
    Ok(HttpResponse::Ok().json(json!({ "conversations": conversations })))
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    /// Keyset cursor: return messages with id strictly less than this.
    pub before: Option<i64>,
    /// Page size (clamped to MAX_HISTORY_LIMIT).
    pub limit: Option<i64>,
}

/// GET /api/chat/conversations/{id}/messages — paginated, decrypted history.
/// Newest-first keyset pagination; response messages are oldest-first.
pub async fn list_messages(
    claims: Claims,
    pool: web::Data<PgPool>,
    key: web::Data<ChatKey>,
    path: web::Path<i64>,
    query: web::Query<HistoryQuery>,
) -> Result<HttpResponse, ApiError> {
    let conversation_id = path.into_inner();

    ensure_participant(pool.get_ref(), conversation_id, claims.user_id).await?;

    let limit = query
        .limit
        .unwrap_or(DEFAULT_HISTORY_LIMIT)
        .clamp(1, MAX_HISTORY_LIMIT);

    let rows = sqlx::query!(
        r#"
        SELECT id, sender_user_id, recipient_user_id,
               content_ciphertext, content_nonce, enc_version,
               created_at, delivered_at, read_at
        FROM chat_messages
        WHERE conversation_id = $1
          AND ($2::bigint IS NULL OR id < $2)
        ORDER BY created_at DESC, id DESC
        LIMIT $3
        "#,
        conversation_id,
        query.before,
        limit
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, conversation_id, "[chat] failed to load history");
        ApiError::Db(e)
    })?;

    let has_more = rows.len() as i64 == limit;

    // Decrypt and flip to oldest-first for display.
    let mut messages: Vec<_> = rows
        .into_iter()
        .map(|r| {
            let body = message_crypto::decrypt_message(
                &key.0,
                &r.content_ciphertext,
                &r.content_nonce,
                r.enc_version,
            )
            .unwrap_or_else(|_| "[unable to decrypt message]".to_string());
            json!({
                "id": r.id,
                "conversation_id": conversation_id,
                "sender_user_id": r.sender_user_id,
                "recipient_user_id": r.recipient_user_id,
                "body": body,
                "created_at": r.created_at.to_rfc3339(),
                "delivered_at": r.delivered_at.map(|t| t.to_rfc3339()),
                "read_at": r.read_at.map(|t| t.to_rfc3339()),
            })
        })
        .collect();
    messages.reverse();

    Ok(HttpResponse::Ok().json(json!({ "messages": messages, "has_more": has_more })))
}

#[derive(Deserialize)]
pub struct MarkReadBody {
    /// Mark read up to and including this message id; null = all unread.
    pub up_to_message_id: Option<i64>,
}

/// POST /api/chat/conversations/{id}/read — mark messages addressed to the caller as read.
pub async fn mark_read(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<i64>,
    body: Option<web::Json<MarkReadBody>>,
) -> Result<HttpResponse, ApiError> {
    let conversation_id = path.into_inner();
    let up_to = body.and_then(|b| b.up_to_message_id);

    ensure_participant(pool.get_ref(), conversation_id, claims.user_id).await?;

    // Best-effort, never blocks the read receipt: opening a conversation is what keeps its
    // attachments' withdrawal clock alive -- see `touch_conversation_blobs`'s doc for why this
    // is a conversation-wide touch rather than per-blob.
    crate::components::api::blossom::touch_conversation_blobs(pool.get_ref(), conversation_id)
        .await;

    let result = sqlx::query!(
        r#"
        UPDATE chat_messages
        SET read_at = NOW()
        WHERE conversation_id = $1
          AND recipient_user_id = $2
          AND read_at IS NULL
          AND ($3::bigint IS NULL OR id <= $3)
        "#,
        conversation_id,
        claims.user_id,
        up_to
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, conversation_id, "[chat] mark-read failed");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(json!({ "marked": result.rows_affected() })))
}

#[derive(Deserialize)]
pub struct SendBody {
    pub peer_npub: String,
    pub body: String,
}

/// POST /api/chat/send — persist a message to a peer (resolving/creating the
/// conversation) and push it to any live recipient sockets.
///
/// This is the fire-and-forget path used for one-off, non-interactive sends
/// (e.g. booking/payment notifications) that don't hold a chat WebSocket. The
/// interactive client/lawyer panels send over the WebSocket instead.
pub async fn send_message(
    claims: Claims,
    pool: web::Data<PgPool>,
    key: web::Data<ChatKey>,
    manager: web::Data<Addr<ChatManager>>,
    body: web::Json<SendBody>,
) -> Result<HttpResponse, ApiError> {
    let sender = claims.user_id;

    let text = body.body.trim();
    if text.is_empty() {
        return Err(ApiError::BadRequest("Message cannot be empty.".to_string()));
    }
    if body.body.len() > MAX_MESSAGE_LEN {
        return Err(ApiError::BadRequest("Message is too long.".to_string()));
    }

    let recipient = resolve_chat_peer(pool.get_ref(), sender, &body.peer_npub).await?;
    let refused = chat_gate::client_send_refused(pool.get_ref(), sender, recipient)
        .await
        .map_err(ApiError::Db)?;
    if refused {
        return Err(ApiError::chat_gated());
    }

    let conversation_id = get_or_create_conversation(pool.get_ref(), sender, recipient)
        .await
        .map_err(|e| {
            error!(error = ?e, "[chat] get_or_create_conversation failed");
            ApiError::Db(e)
        })?;

    let (ciphertext, nonce) = message_crypto::encrypt_message(&key.0, text).map_err(|e| {
        error!(error = ?e, "[chat] encryption failed");
        ApiError::Internal("Could not encrypt message.".to_string())
    })?;

    let rec = sqlx::query!(
        r#"
        INSERT INTO chat_messages
            (conversation_id, sender_user_id, recipient_user_id,
             content_ciphertext, content_nonce, enc_version)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, created_at
        "#,
        conversation_id,
        sender,
        recipient,
        ciphertext,
        nonce,
        message_crypto::ENC_VERSION
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, conversation_id, "[chat] failed to persist message");
        ApiError::Db(e)
    })?;
    let (id, created_at) = (rec.id, rec.created_at);

    if let Err(e) = sqlx::query!(
        "UPDATE conversations SET last_message_at = $1 WHERE id = $2",
        created_at,
        conversation_id
    )
    .execute(pool.get_ref())
    .await
    {
        error!(error = ?e, conversation_id, "[chat] failed to bump last_message_at");
    }

    // Push to any live sockets (recipient + sender's other tabs).
    let payload = json!({
        "type": "message",
        "id": id,
        "conversation_id": conversation_id,
        "sender_user_id": sender,
        "recipient_user_id": recipient,
        "body": text,
        "created_at": created_at.to_rfc3339(),
    })
    .to_string();
    manager.do_send(DeliverMessage {
        conversation_id,
        sender_user_id: sender,
        recipient_user_id: recipient,
        exclude_session: None,
        message_id: id,
        payload,
    });

    Ok(HttpResponse::Ok().json(json!({
        "id": id,
        "conversation_id": conversation_id,
        "created_at": created_at.to_rfc3339(),
    })))
}

/// GET /api/chat/conversations/with/{peer_npub} — resolve (or create) the
/// conversation id for the caller and a peer identified by npub.
pub async fn conversation_with(
    claims: Claims,
    pool: web::Data<PgPool>,
    path: web::Path<String>,
) -> Result<HttpResponse, ApiError> {
    let peer_npub = path.into_inner();

    let peer_id = resolve_chat_peer(pool.get_ref(), claims.user_id, &peer_npub).await?;

    let id = get_or_create_conversation(pool.get_ref(), claims.user_id, peer_id)
        .await
        .map_err(|e| {
            error!(error = ?e, "[chat] get_or_create_conversation failed");
            ApiError::Db(e)
        })?;
    Ok(HttpResponse::Ok().json(json!({
        "conversation_id": id, "peer_user_id": peer_id, "peer_npub": peer_npub
    })))
}
