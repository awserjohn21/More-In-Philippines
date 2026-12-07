//! Binary files handed over in a consultation's Documents tab.
//!
//! Bytes stream through this backend rather than a presigned PUT, which lets the magic-byte
//! check run before anything is stored and works in CI/dev where `STORAGE_*` is unset.
//!
//! Upload and list are open to anyone admitted into the session running now — a client needs to
//! be able to hand a document over. Fetching the bytes and deleting are the lawyer's alone: `rooms.room_id` IS
//! the owning lawyer's `users.id` (see `room_auth`), so that is one equality, no lookup.

use actix_web::{web, HttpRequest, HttpResponse};
use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use serde::Serialize;
use sqlx::PgPool;
use tracing::error;
use uuid::Uuid;

use crate::components::authentication::room_auth::{current_session_epoch, session_member_access};
use crate::components::errors::ApiError;
use crate::components::services::session_doc_store;
use crate::components::structs::auth::Claims;
use crate::components::websockets::video_conference::{IsDocumentPresented, WebSocketManager};

/// 25 MB, or 50 MB for video — mirrors `attachmentPolicy.ts` so the UI and the server agree.
const MAX_BYTES: usize = 25 * 1024 * 1024;
const MAX_BYTES_VIDEO: usize = 50 * 1024 * 1024;
const MAX_FILENAME_CHARS: usize = 255;
/// Documents one consultation may hold. Upload is open to any participant, and nothing else
/// bounds how many rows or objects one room can accumulate — the size cap limits each file,
/// not the count. Generous against real use (a consultation handing over a dozen exhibits is
/// ordinary) and still a ceiling.
const MAX_DOCUMENTS_PER_SESSION: i64 = 200;

/// (extension, MIME, is_video). Kept in step with `EXTENSION_TO_MIME` in `attachmentPolicy.ts`;
/// the parity test asserts the counts match.
pub const ALLOWED_TYPES: &[(&str, &str, bool)] = &[
    ("pdf", "application/pdf", false),
    ("png", "image/png", false),
    ("jpg", "image/jpeg", false),
    ("jpeg", "image/jpeg", false),
    ("txt", "text/plain", false),
    (
        "docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        false,
    ),
    (
        "xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        false,
    ),
    ("xls", "application/vnd.ms-excel", false),
    (
        "pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        false,
    ),
    ("odt", "application/vnd.oasis.opendocument.text", false),
    ("mp4", "video/mp4", true),
];

pub struct UploadType {
    pub extension: &'static str,
    pub mime: &'static str,
    pub max_bytes: usize,
}

/// Pure, so it is testable without a database or storage.
pub fn resolve_session_upload_type(filename: &str, size: usize) -> Result<UploadType, ApiError> {
    // The name is client-supplied and ends up in a `Content-Disposition` twice over (plain plus
    // percent-encoded), so an unbounded one becomes an unbounded response header. 255 is the
    // conventional filesystem limit and far past anything a person types.
    if filename.chars().count() > MAX_FILENAME_CHARS {
        return Err(ApiError::BadRequest("That file's name is too long.".into()));
    }

    let ext = filename
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .ok_or_else(|| ApiError::BadRequest("File has no extension.".into()))?;

    let (extension, mime, is_video) = ALLOWED_TYPES
        .iter()
        .find(|(e, _, _)| *e == ext)
        .copied()
        .ok_or_else(|| ApiError::BadRequest(format!("{ext} files are not accepted here.")))?;

    let max_bytes = if is_video { MAX_BYTES_VIDEO } else { MAX_BYTES };
    if size == 0 {
        return Err(ApiError::BadRequest("That file is empty.".into()));
    }
    if size > max_bytes {
        return Err(ApiError::BadRequest(format!(
            "That file is too large. The limit is {} MB.",
            max_bytes / (1024 * 1024)
        )));
    }

    Ok(UploadType {
        extension,
        mime,
        max_bytes,
    })
}

/// Rejects a file whose bytes disagree with its extension. `txt` has no signature, and the
/// Office formats are all ZIP containers, so this catches renames rather than proving format.
pub fn magic_bytes_ok(extension: &str, bytes: &[u8]) -> bool {
    let starts = |sig: &[u8]| bytes.len() >= sig.len() && &bytes[..sig.len()] == sig;
    match extension {
        "pdf" => starts(b"%PDF-"),
        "png" => starts(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
        "jpg" | "jpeg" => starts(&[0xFF, 0xD8, 0xFF]),
        "docx" | "xlsx" | "pptx" | "odt" => starts(&[0x50, 0x4B, 0x03, 0x04]),
        "xls" => starts(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]),
        "mp4" => bytes.len() >= 8 && &bytes[4..8] == b"ftyp",
        _ => true,
    }
}

/// RFC 6266 `Content-Disposition`. Header values are latin-1, so a name like
/// `Kontrata_Señor.pdf` cannot go in raw — actix would reject the header and fail the whole
/// download. The ASCII `filename` is the fallback; `filename*` carries the real one.
pub fn content_disposition(filename: &str) -> String {
    let ascii: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!(
        "attachment; filename=\"{}\"; filename*=UTF-8''{}",
        ascii,
        urlencoding::encode(filename)
    )
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SessionDocumentRow {
    pub id: i64,
    pub room_id: i32,
    pub session_epoch: i32,
    pub uploader_user_id: i32,
    pub file_key: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub created_at: DateTime<Utc>,
}

const COLUMNS: &str = "id, room_id, session_epoch, uploader_user_id, file_key, filename, \
                       mime_type, size_bytes, created_at";

/// Someone admitted into the session running now, not merely booked: the next client's booking
/// opens before the previous client's session ends (audit H-04).
async fn require_participant(pool: &PgPool, claims: &Claims, room_id: i32) -> Result<(), ApiError> {
    if session_member_access(pool, claims, room_id)
        .await?
        .allowed()
    {
        return Ok(());
    }
    Err(ApiError::Forbidden(
        "You are not authorized for this room.".into(),
    ))
}

/// The room's own lawyer. Also covers the participant check, since the owner always passes it.
fn require_owning_lawyer(claims: &Claims, room_id: i32) -> Result<(), ApiError> {
    if claims.user_id == room_id {
        return Ok(());
    }
    Err(ApiError::Forbidden(
        "Only the lawyer for this consultation can access its files.".into(),
    ))
}

/// Read server-side: a client-supplied epoch could seed the next consultation's list.
async fn current_epoch(pool: &PgPool, room_id: i32) -> Result<i32, ApiError> {
    current_session_epoch(pool, room_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("No such room.".into()))
}

/// `POST /api/session_documents/{room_id}` — raw bytes, `X-Filename` names the file.
pub async fn upload_session_document(
    req: HttpRequest,
    path: web::Path<i32>,
    mut payload: web::Payload,
    pool: web::Data<PgPool>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    let room_id = path.into_inner();
    require_participant(pool.get_ref(), &claims, room_id).await?;

    // Percent-encoded by the client: HTTP header values are latin-1, so a filename with any
    // non-ASCII character (ñ, CJK) cannot be sent raw — the browser refuses to set the header.
    let filename = req
        .headers()
        .get("X-Filename")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| urlencoding::decode(v).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::BadRequest("Missing X-Filename.".into()))?;

    // Extension decides the cap, so it is known before reading; the stream is cut the moment
    // it exceeds that rather than buffering a hostile upload.
    let declared = resolve_session_upload_type(&filename, 1)?;
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = payload.next().await {
        let chunk = chunk.map_err(|e| ApiError::BadRequest(format!("Upload failed: {e}")))?;
        if bytes.len() + chunk.len() > declared.max_bytes {
            return Err(ApiError::BadRequest(format!(
                "That file is too large. The limit is {} MB.",
                declared.max_bytes / (1024 * 1024)
            )));
        }
        bytes.extend_from_slice(&chunk);
    }

    let resolved = resolve_session_upload_type(&filename, bytes.len())?;
    if !magic_bytes_ok(resolved.extension, &bytes) {
        return Err(ApiError::BadRequest(
            "That file's contents do not match its extension.".into(),
        ));
    }

    let epoch = current_epoch(pool.get_ref(), room_id).await?;

    // Checked before the object is stored, so a refused upload leaves nothing behind. Counted
    // live rather than tracked: a soft-deleted row is on its way out and should not hold a
    // slot. This races under concurrent uploads and may admit a few over the line, which is
    // the right trade — the point is a ceiling, not an exact quota.
    let live: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM public.session_documents
          WHERE room_id = $1 AND session_epoch = $2 AND deleted_at IS NULL",
    )
    .bind(room_id)
    .bind(epoch)
    .fetch_one(pool.get_ref())
    .await
    .map_err(ApiError::Db)?;
    if live >= MAX_DOCUMENTS_PER_SESSION {
        return Err(ApiError::BadRequest(format!(
            "This consultation already holds {MAX_DOCUMENTS_PER_SESSION} documents. \
             Delete one before adding another."
        )));
    }

    let size = bytes.len() as i64;
    let file_key = format!(
        "session-documents/{room_id}/{epoch}/{}.{}",
        Uuid::new_v4(),
        resolved.extension
    );

    session_doc_store::put(&file_key, bytes, resolved.mime)
        .await
        .map_err(|e| ApiError::Internal(format!("Could not store the file: {e}")))?;

    // Storage first: a row with no object would 404 on download, while an object with no row
    // is caught by the retention sweep.
    let row = sqlx::query_as::<_, SessionDocumentRow>(&format!(
        "INSERT INTO public.session_documents
             (room_id, session_epoch, uploader_user_id, file_key, filename, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING {COLUMNS}"
    ))
    .bind(room_id)
    .bind(epoch)
    .bind(claims.user_id)
    .bind(&file_key)
    .bind(&filename)
    .bind(resolved.mime)
    .bind(size)
    .fetch_one(pool.get_ref())
    .await;

    match row {
        Ok(row) => Ok(HttpResponse::Ok().json(row)),
        Err(e) => {
            let _ = session_doc_store::delete(&file_key).await;
            Err(ApiError::Db(e))
        }
    }
}

/// `GET /api/session_documents/{room_id}` — this session's files only.
pub async fn list_session_documents(
    path: web::Path<i32>,
    pool: web::Data<PgPool>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    let room_id = path.into_inner();
    require_participant(pool.get_ref(), &claims, room_id).await?;
    let epoch = current_epoch(pool.get_ref(), room_id).await?;

    let rows = sqlx::query_as::<_, SessionDocumentRow>(&format!(
        "SELECT {COLUMNS} FROM public.session_documents
          WHERE room_id = $1 AND session_epoch = $2 AND deleted_at IS NULL
          ORDER BY created_at"
    ))
    .bind(room_id)
    .bind(epoch)
    .fetch_all(pool.get_ref())
    .await
    .map_err(ApiError::Db)?;

    Ok(HttpResponse::Ok().json(rows))
}

/// `GET /api/session_documents/{room_id}/{id}/content` — the lawyer's alone.
pub async fn download_session_document(
    path: web::Path<(i32, i64)>,
    pool: web::Data<PgPool>,
    manager: web::Data<actix::Addr<WebSocketManager>>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    let (room_id, id) = path.into_inner();

    let is_owning_lawyer = require_owning_lawyer(&claims, room_id).is_ok();

    // Membership is settled before anything is looked up, so a stranger still learns nothing
    // about which ids exist.
    if !is_owning_lawyer {
        require_participant(pool.get_ref(), &claims, room_id).await?;
    }

    // Scoped to the current consultation, like `list_session_documents`. The two disagreed:
    // list was epoch-filtered and this was not, so a document from a previous consultation in
    // the same room stayed fetchable by id even though nothing would ever show it. Neither
    // route to a document needs the older ones — the list is the only enumeration, and a
    // presentation happens inside the session — so the looser scope bought nothing and left
    // an id-guessing path across consultations.
    let epoch = current_epoch(pool.get_ref(), room_id).await?;
    let row = sqlx::query_as::<_, SessionDocumentRow>(&format!(
        "SELECT {COLUMNS} FROM public.session_documents
          WHERE id = $1 AND room_id = $2 AND session_epoch = $3 AND deleted_at IS NULL"
    ))
    .bind(id)
    .bind(room_id)
    .bind(epoch)
    .fetch_optional(pool.get_ref())
    .await
    .map_err(ApiError::Db)?
    .ok_or_else(|| ApiError::NotFound("No such document.".into()))?;

    // The room's lawyer may always fetch. A participant may fetch two things: whatever is
    // currently on the room's stage, and anything they uploaded themselves.
    //
    // Neither widens disclosure. Presenting already shows the document to everyone in the
    // room, so serving those same bytes tells them nothing new; and the uploader supplied the
    // bytes in the first place. A participant still cannot enumerate or fetch what someone
    // else uploaded, which is what `require_owning_lawyer` was protecting.
    //
    // The uploader case exists because documents do not survive the consultation
    // (`erase_ended_session`). The client UI serves a client's own upload back from an
    // in-memory copy held since the upload, which a page reload discards — after which the
    // server was the only remaining source and refused them their own file, right up until it
    // was permanently erased. Downloading is the only way anything survives the session, so
    // "you may not retrieve what you yourself sent" is not a boundary worth keeping.
    if !is_owning_lawyer && row.uploader_user_id != claims.user_id {
        let presented = manager
            .send(IsDocumentPresented {
                room_id: room_id.to_string(),
                document_id: id,
            })
            .await
            .map_err(|e| {
                error!(error = ?e, "[session-docs] presented-document check failed");
                ApiError::Internal("Could not check what is being presented.".into())
            })?;
        if !presented {
            return Err(ApiError::Forbidden(
                "Only the lawyer for this consultation can open its files.".into(),
            ));
        }
    }

    let bytes = session_doc_store::get(&row.file_key)
        .await
        .map_err(|e| ApiError::Internal(format!("Could not read the file: {e}")))?
        .ok_or_else(|| ApiError::NotFound("That file is no longer stored.".into()))?;

    Ok(HttpResponse::Ok()
        .content_type(row.mime_type.as_str())
        .insert_header(("Content-Disposition", content_disposition(&row.filename)))
        .insert_header(("Cache-Control", "private, no-store"))
        .body(bytes))
}

/// `DELETE /api/session_documents/{room_id}/{id}` — soft, so the sweep can still erase the
/// object and a mis-click is recoverable.
pub async fn delete_session_document(
    path: web::Path<(i32, i64)>,
    pool: web::Data<PgPool>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    let (room_id, id) = path.into_inner();
    require_owning_lawyer(&claims, room_id)?;

    let affected = sqlx::query(
        "UPDATE public.session_documents SET deleted_at = NOW()
          WHERE id = $1 AND room_id = $2 AND deleted_at IS NULL",
    )
    .bind(id)
    .bind(room_id)
    .execute(pool.get_ref())
    .await
    .map_err(ApiError::Db)?
    .rows_affected();

    if affected == 0 {
        return Err(ApiError::NotFound("No such document.".into()));
    }
    Ok(HttpResponse::NoContent().finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_an_extension_that_is_not_allowed() {
        assert!(resolve_session_upload_type("payload.exe", 10).is_err());
        assert!(resolve_session_upload_type("noextension", 10).is_err());
    }

    #[test]
    fn caps_video_higher_than_everything_else() {
        assert!(resolve_session_upload_type("clip.mp4", 40 * 1024 * 1024).is_ok());
        assert!(resolve_session_upload_type("scan.pdf", 40 * 1024 * 1024).is_err());
        assert!(resolve_session_upload_type("scan.pdf", 24 * 1024 * 1024).is_ok());
        assert!(resolve_session_upload_type("clip.mp4", 51 * 1024 * 1024).is_err());
    }

    #[test]
    fn rejects_an_empty_file() {
        assert!(resolve_session_upload_type("scan.pdf", 0).is_err());
    }

    #[test]
    fn stores_the_real_mime_not_octet_stream() {
        let t = resolve_session_upload_type("brief.docx", 1024).unwrap();
        assert_eq!(
            t.mime,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
    }

    #[test]
    fn magic_bytes_catch_a_renamed_file() {
        assert!(magic_bytes_ok("pdf", b"%PDF-1.7 rest"));
        assert!(!magic_bytes_ok("pdf", &[0x50, 0x4B, 0x03, 0x04]));
        assert!(magic_bytes_ok("docx", &[0x50, 0x4B, 0x03, 0x04, 0x00]));
        assert!(!magic_bytes_ok("png", b"not a png"));
        // No signature exists for plain text, so it is accepted as-is.
        assert!(magic_bytes_ok("txt", b"anything"));
    }

    #[test]
    fn rejects_an_unbounded_filename() {
        let long = format!("{}.pdf", "a".repeat(MAX_FILENAME_CHARS));
        assert!(resolve_session_upload_type(&long, 1024).is_err());
        let ok = format!("{}.pdf", "a".repeat(MAX_FILENAME_CHARS - 8));
        assert!(resolve_session_upload_type(&ok, 1024).is_ok());
        // Counted in chars, not bytes — a multi-byte name must not be rejected early.
        let multibyte = format!("{}.pdf", "ñ".repeat(200));
        assert!(resolve_session_upload_type(&multibyte, 1024).is_ok());
    }

    #[test]
    fn the_stored_key_never_embeds_the_filename() {
        // Traversal safety is structural: the key is `session-documents/{room}/{epoch}/{uuid}.{ext}`
        // and the extension comes from the allowlist, so a name like "../../etc/passwd.pdf"
        // contributes nothing to the path.
        let t = resolve_session_upload_type("../../etc/passwd.pdf", 1024).unwrap();
        assert_eq!(t.extension, "pdf");
    }

    #[test]
    fn a_percent_encoded_filename_survives_the_round_trip() {
        // What `encodeURIComponent` produces for "Kontrata_Señor Ramírez.pdf" — the header
        // could not carry those bytes raw, and the extension must still resolve after decoding.
        let encoded = "Kontrata_Se%C3%B1or%20Ram%C3%ADrez.pdf";
        let decoded = urlencoding::decode(encoded).unwrap().to_string();
        assert_eq!(decoded, "Kontrata_Señor Ramírez.pdf");
        assert_eq!(
            resolve_session_upload_type(&decoded, 1024).unwrap().mime,
            "application/pdf"
        );
    }

    #[test]
    fn content_disposition_stays_header_safe() {
        let header = content_disposition("Kontrata_Señor \"quoted\".pdf");
        assert!(header.is_ascii(), "header values are latin-1: {header}");
        // The quote is neutralised so it cannot close the quoted-string early.
        assert!(header.contains("filename=\"Kontrata_Se_or _quoted_.pdf\""));
        assert!(header.contains("filename*=UTF-8''Kontrata_Se%C3%B1or"));
    }

    #[test]
    fn the_per_session_cap_leaves_room_for_real_use() {
        // A consultation handing over a dozen exhibits is ordinary; the cap exists to bound an
        // unbounded uploader, not to ration normal work.
        assert!(MAX_DOCUMENTS_PER_SESSION >= 100);
    }

    #[test]
    fn extension_list_matches_the_frontend_policy() {
        // attachmentPolicy.ts's EXTENSION_TO_MIME has 11 entries; drift means a file the UI
        // accepts and the server refuses.
        assert_eq!(ALLOWED_TYPES.len(), 11);
    }
}
