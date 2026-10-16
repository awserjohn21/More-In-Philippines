use actix_web::{web, HttpRequest, HttpResponse};
use aws_sdk_s3::presigning::PresigningConfig;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tracing::{debug, error, info};

use crate::components::authentication::global_auth::{check_auth_bearer, claims_from_req};
use crate::components::authentication::tab_guard::tab_decision;
use crate::components::errors::ApiError;
use crate::components::services::storage;
use crate::components::services::tab_access_cache::TabAccessCache;
use crate::components::structs::auth::{Claims, DocSigning};

/// Request body for file upload: MIME type (e.g. image/png).
/// Request body for file upload.
use crate::components::structs::aws::{GeocodeRequest, GeocodeResponse, PlaceType};
#[derive(Serialize, Deserialize, Debug)]
pub struct File {
    /// The MIME type of the file (e.g., "image/png").
    pub file_type: String,
}

/// Lifetime of a presigned upload URL. It is a bearer credential that leaks like any URL, and
/// the browser PUTs within a second of asking — the previous 10 minutes was pure replay window.
const UPLOAD_URL_TTL: Duration = Duration::from_secs(120);

/// Extension for an accepted upload type, `Err` for anything else.
///
/// Replaces a per-handler `_ => "bin"` fallback that made the allow-list decorative: any MIME
/// string produced a presigned PUT, so a bucket of legal documents doubled as file hosting.
///
/// Only constrains the header, which is signed — not the bytes. Magic-byte sniffing belongs
/// where the submission is accepted.
fn extension_for(file_type: &str, allow_pdf: bool) -> Result<&'static str, ApiError> {
    match file_type {
        "image/png" => Ok("png"),
        "image/jpeg" => Ok("jpg"),
        "image/webp" => Ok("webp"),
        "application/pdf" if allow_pdf => Ok("pdf"),
        _ => Err(ApiError::BadRequest(format!(
            "Unsupported file type: {file_type}"
        ))),
    }
}

#[derive(serde::Deserialize)]
struct NominatimAddress {
    country: Option<String>,
    state: Option<String>,
    region: Option<String>, // PH: Nominatim sometimes uses this instead of `state`
    county: Option<String>,
    city: Option<String>,
    town: Option<String>,
    municipality: Option<String>,
    suburb: Option<String>,
    neighbourhood: Option<String>,
    road: Option<String>,
}

#[derive(serde::Deserialize)]
struct NominatimResult {
    lat: String,
    lon: String,
    address: NominatimAddress,
}

fn map_nominatim_address(addr: &NominatimAddress) -> PlaceType {
    PlaceType {
        country: addr.country.clone(),
        region: addr.state.clone().or_else(|| addr.region.clone()),
        sub_region: addr.county.clone(),
        municipality: addr
            .city
            .clone()
            .or_else(|| addr.town.clone())
            .or_else(|| addr.municipality.clone()),
        neighborhood: addr.suburb.clone().or_else(|| addr.neighbourhood.clone()),
        street: addr.road.clone(),
    }
}

/// Profile picture upload. **Still unauthenticated — a known gap, not an oversight.**
///
/// `CGenerateKey.tsx` mints the keypair in the same function that uploads the picture, so no
/// token exists yet; requiring one breaks signup. Ditto `get_identity_upload_url` below, which
/// serves signup (pre-auth) and resubmission (post-auth).
///
/// Both therefore rely on the type allow-list and short TTL, which bound *what* an anonymous
/// caller stores, not *that* they can. Closing it needs a signup-scoped one-time token or a
/// backend-proxied upload.
/// Namespaces a key by the caller when there is one.
///
/// Both callers below stay reachable without a token, because signup uploads a picture and an
/// ID before the keypair that would authenticate it exists. That gap is unchanged. What this
/// adds is attribution for the majority of traffic that *is* authenticated — resubmission, a
/// later profile-picture change — so those objects carry who wrote them instead of landing in
/// one flat anonymous prefix. `anon/` is then a much smaller surface to reason about, and to
/// sweep, than the whole bucket.
///
/// Reads the header itself via `check_auth_bearer` rather than extracting `Claims`: these
/// routes are deliberately outside `bearer_auth_middleware` (see main.rs), and `Claims`'
/// extractor only reads what that middleware inserts — so `Option<Claims>` here would be
/// `None` for every caller, authenticated or not, and this would namespace nothing.
fn owner_prefix(req: &HttpRequest) -> String {
    check_auth_bearer(req).map_or_else(|_| "anon".to_string(), |c| c.user_id.to_string())
}

pub async fn get_upload_url(
    req: HttpRequest,
    file: web::Json<File>,
) -> Result<HttpResponse, ApiError> {
    let file_type = &file.file_type;
    let owner = owner_prefix(&req);
    debug!(file_type, owner, "get_upload_url request received");

    // Profile pictures only — a PDF avatar is not a thing, so PDF stays off here.
    let ext = extension_for(file_type, false)?;

    let client = storage::build_client().await;

    let bucket = storage::media_bucket();
    let key = format!("uploads/{}/{}.{}", owner, uuid::Uuid::new_v4(), ext);
    let expires = UPLOAD_URL_TTL;

    let presign_cfg = PresigningConfig::expires_in(expires).map_err(|e| {
        error!(error = ?e, "failed to build presign config for upload");
        ApiError::Internal("Failed to generate upload URL".into())
    })?;
    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        .presigned(presign_cfg)
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to create presigned upload request");
            ApiError::Internal("Failed to generate upload URL".into())
        })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_url": storage::public_url(bucket, &key)
    })))
}

/// Presigned PUT for a pro bono eligibility document. **Bearer token required.**
///
/// Until 2026-09-17 it was not: any caller, with no account, could get a write capability into
/// the bucket holding indigency certificates, unbounded (GCS takes 5 TiB per object).
///
/// The key carries the uploader's account id so objects are attributable. Nothing parses keys
/// — they are stored verbatim — so existing ones keep resolving.
pub async fn get_pro_bono_upload_url(
    file: web::Json<File>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    debug!(file_type = %file.file_type, user_id = claims.user_id, "get_pro_bono_upload_url request received");
    let file_type = &file.file_type;

    let ext = extension_for(file_type, true)?;

    let client = storage::build_client().await;

    let bucket = storage::document_bucket();
    let key = format!(
        "pro-bono-uploads/{}/{}.{}",
        claims.user_id,
        uuid::Uuid::new_v4(),
        ext
    );
    let expires = UPLOAD_URL_TTL;

    let presign_cfg = PresigningConfig::expires_in(expires).map_err(|e| {
        error!(error = ?e, "failed to build presign config for pro bono upload");
        ApiError::Internal("Failed to generate upload URL".into())
    })?;
    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        .presigned(presign_cfg)
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to create presigned pro bono upload request");
            ApiError::Internal("Failed to generate upload URL".into())
        })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    })))
}

/// Returns a presigned PUT URL and file key for onboarding identity document upload
/// (lawyer affidavit/ID/face verification, tech-admin ID/selfie) to the dedicated
/// `autodrafter-identity` bucket. Kept separate from
/// `get_pro_bono_upload_url` so identity documents never land in the case-document bucket.
pub async fn get_identity_upload_url(
    req: HttpRequest,
    file: web::Json<File>,
) -> Result<HttpResponse, ApiError> {
    crate::components::errors::ensure_web_lawyer_signup()?;
    let owner = owner_prefix(&req);
    debug!(file_type = %file.file_type, owner, "get_identity_upload_url request received");
    let file_type = &file.file_type;

    // Unauthenticated for the reason given on `get_upload_url` above: the lawyer signup flow
    // reaches here before a token exists. Same known gap, same planned fix.
    let ext = extension_for(file_type, true)?;

    let client = storage::build_client().await;

    let bucket = storage::identity_bucket();
    let key = format!(
        "identity-uploads/{}/{}.{}",
        owner,
        uuid::Uuid::new_v4(),
        ext
    );
    let expires = UPLOAD_URL_TTL;

    let presign_cfg = PresigningConfig::expires_in(expires).map_err(|e| {
        error!(error = ?e, "failed to build presign config for identity upload");
        ApiError::Internal("Failed to generate upload URL".into())
    })?;
    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        .presigned(presign_cfg)
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to create presigned identity upload request");
            ApiError::Internal("Failed to generate upload URL".into())
        })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    })))
}

/// Returns a presigned PUT URL and file key for a manual Lightning/BTCPay payment-proof
/// screenshot upload, to the `autodrafter-document` bucket. Kept separate
/// from `get_pro_bono_upload_url` so manual payment proofs don't land under the
/// `pro-bono-uploads/` prefix meant for actual pro-bono eligibility documents.
/// **Bearer token required**, same reason as the pro bono endpoint. Its only caller is a client
/// who has already booked, so there was no pre-auth caller to break.
pub async fn get_payment_proof_upload_url(
    file: web::Json<File>,
    claims: Claims,
) -> Result<HttpResponse, ApiError> {
    debug!(file_type = %file.file_type, user_id = claims.user_id, "get_payment_proof_upload_url request received");
    let file_type = &file.file_type;

    let ext = extension_for(file_type, true)?;

    let client = storage::build_client().await;

    let bucket = storage::document_bucket();
    let key = format!(
        "manual-verification/{}/{}.{}",
        claims.user_id,
        uuid::Uuid::new_v4(),
        ext
    );
    let expires = UPLOAD_URL_TTL;

    let presign_cfg = PresigningConfig::expires_in(expires).map_err(|e| {
        error!(error = ?e, "failed to build presign config for payment proof upload");
        ApiError::Internal("Failed to generate upload URL".into())
    })?;
    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        .presigned(presign_cfg)
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to create presigned payment proof upload request");
            ApiError::Internal("Failed to generate upload URL".into())
        })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    })))
}

/// Shared helper: returns a viewable URL for `key`. Uploads can now land on either S3
/// (an opaque key needing a presigned GET) or a Blossom server (already a full public
/// URL), so a `key` that's already an http(s) URL is returned unchanged. Used by both
/// the HTTP handler and the screening/affidavit workers.
pub async fn presign_document_key(key: &str, bucket: &str) -> Result<String, String> {
    if key.starts_with("http://") || key.starts_with("https://") {
        return Ok(key.to_string());
    }

    let client = storage::build_client().await;
    let presign_cfg =
        PresigningConfig::expires_in(Duration::from_secs(600)).map_err(|e| e.to_string())?;
    client
        .get_object()
        .bucket(bucket)
        .key(key)
        .presigned(presign_cfg)
        .await
        .map(|p| p.uri().to_string())
        .map_err(|e| e.to_string())
}

/// Resolves which record (if any) a document key belongs to, whether `claims` is
/// entitled to view it (owner/uploader/subject, or an authorized reviewer role), and
/// which bucket that record's key lives in. Checked in this order, first match wins; a
/// key found in none of these tables is denied, since there is no legitimate reason to
/// presign a key nothing tracks.
async fn resolve_document_access(
    pool: &sqlx::PgPool,
    claims: &Claims,
    tab_cache: &TabAccessCache,
    key: &str,
) -> Result<Option<(bool, &'static str)>, ApiError> {
    // Payment proofs: strictly the booking's own client and lawyer — no super_admin
    // override, by design. Even Super Admin can't view these through this endpoint.
    if let Some(row) = sqlx::query!(
        "SELECT s.client_id, s.lawyer_id
         FROM slot_payments sp
         JOIN lawyer_time_slots s ON s.id = sp.slot_id
         WHERE sp.payment_proof_key = $1",
        key
    )
    .fetch_optional(pool)
    .await?
    {
        let user_id = claims.user_id as i64;
        let allowed = row.client_id == Some(user_id) || row.lawyer_id == user_id;
        return Ok(Some((allowed, storage::document_bucket())));
    }

    if let Some(row) = sqlx::query!(
        "SELECT client_id, lawyer_id FROM screening_submissions WHERE certificate_key = $1",
        key
    )
    .fetch_optional(pool)
    .await?
    {
        let user_id = claims.user_id;
        let allowed = row.client_id == user_id || row.lawyer_id == user_id;
        return Ok(Some((allowed, storage::document_bucket())));
    }

    // A runtime query rather than `query!`, so no `.sqlx` cache entry is needed for it.
    if let Some((client_id, lawyer_id)) = sqlx::query_as::<_, (i32, i32)>(
        "SELECT client_id, lawyer_id FROM screening_submissions WHERE signed_declaration_key = $1",
    )
    .bind(key)
    .fetch_optional(pool)
    .await?
    {
        let allowed = client_id == claims.user_id || lawyer_id == claims.user_id;
        return Ok(Some((allowed, storage::document_bucket())));
    }

    // Encrypted evidence is excluded: a presigned link would only return ciphertext. Reviewers
    // read it through `get_evidence`, and the key falls through to the deny at the end.
    if let Some((lawyer_id,)) = sqlx::query_as::<_, (Option<i32>,)>(
        "SELECT lawyer_id FROM affidavit_screening_submissions
         WHERE (selfie_key = $1 OR affidavit_key = $1 OR id_card_key = $1)
           AND wrapped_file_key IS NULL AND key_destroyed_at IS NULL",
    )
    .bind(key)
    .fetch_optional(pool)
    .await?
    {
        let allowed = lawyer_id == Some(claims.user_id)
            || tab_decision(Some(tab_cache), &claims.role, "lawyers");
        return Ok(Some((allowed, storage::identity_bucket())));
    }

    // Pro-bono docs: no dedicated tab_key exists for this yet, so paralegal access is a
    // direct role check rather than `tab_decision` — unlike `lawyers` below, this isn't
    // Host-toggleable via the tab permissions matrix.
    if let Some(row) = sqlx::query!(
        "SELECT lawyer_id FROM probono_requests WHERE document1 = $1 OR document2 = $1",
        key
    )
    .fetch_optional(pool)
    .await?
    {
        let allowed = row.lawyer_id == claims.user_id
            || claims.role == "paralegal"
            || crate::components::structs::roles::is_host_role(&claims.role);
        return Ok(Some((allowed, storage::document_bucket())));
    }

    Ok(None)
}

/// Returns a presigned GET URL for a document by key (10 min expiry), resolved against
/// whichever bucket (`autodrafter-document` or `autodrafter-identity`) the matched record
/// actually lives in. Gated by `resolve_document_access` — bearer auth alone isn't enough
/// here, since a key belongs to a specific booking/submission that only its owner or an
/// authorized reviewer role should be able to view.
pub async fn sign_url(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    tab_cache: web::Data<TabAccessCache>,
    key_file: web::Json<DocSigning>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req)?;

    let (allowed, bucket) = resolve_document_access(
        pool.get_ref(),
        &claims,
        tab_cache.get_ref(),
        &key_file.key_file,
    )
    .await?
    .ok_or_else(|| ApiError::Forbidden("You don't have access to this document.".into()))?;
    if !allowed {
        return Err(ApiError::Forbidden(
            "You don't have access to this document.".into(),
        ));
    }

    let url = presign_document_key(&key_file.key_file, bucket)
        .await
        .map_err(|e| {
            error!(error = %e, "failed to sign document url");
            ApiError::Internal("Failed to generate document URL".into())
        })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "url": url })))
}
pub async fn get_geocode_address(
    request: web::Json<GeocodeRequest>,
) -> Result<HttpResponse, ApiError> {
    let address = &request.address;
    info!(address, "[GEOCODE] request received");

    let client = reqwest::Client::new();
    let response = client
        .get("https://nominatim.openstreetmap.org/search")
        .query(&[
            ("format", "json"),
            ("q", address.as_str()),
            ("limit", "1"),
            ("addressdetails", "1"),
        ])
        .header("User-Agent", "MoreInLaw/1.0 (dev1@main-org.example)")
        .send()
        .await;

    match response {
        Ok(resp) => match resp.json::<Vec<NominatimResult>>().await {
            Ok(results) if !results.is_empty() => {
                let result = &results[0];
                let latitude: f64 = result.lat.parse().unwrap_or(0.0);
                let longitude: f64 = result.lon.parse().unwrap_or(0.0);
                let coord = geohash::Coord {
                    x: longitude,
                    y: latitude,
                };
                let geohash_str = geohash::encode(coord, 9).unwrap_or_default();
                debug!(latitude, longitude, geohash = %geohash_str, "[GEOCODE] success");
                Ok(HttpResponse::Ok().json(GeocodeResponse {
                    latitude,
                    longitude,
                    label: map_nominatim_address(&result.address),
                    geohash: geohash_str,
                }))
            }
            Ok(_) => Err(ApiError::NotFound("Address not found".into())),
            Err(err) => {
                error!(error = ?err, "[GEOCODE] parse error");
                Err(ApiError::Upstream(
                    "Failed to parse geocoding response".into(),
                ))
            }
        },
        Err(err) => {
            error!(error = ?err, "[GEOCODE] request error");
            Err(ApiError::Upstream("Geocoding request failed".into()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The old `_ => "bin"` fallback accepted every MIME string, so these assert refusal as
    /// much as mapping.
    mod extension_for {
        use super::*;

        #[test]
        fn maps_the_accepted_image_types() {
            assert_eq!(extension_for("image/png", false).unwrap(), "png");
            assert_eq!(extension_for("image/jpeg", false).unwrap(), "jpg");
            assert_eq!(extension_for("image/webp", false).unwrap(), "webp");
        }

        #[test]
        fn pdf_only_where_documents_are_expected() {
            assert_eq!(extension_for("application/pdf", true).unwrap(), "pdf");
            // Avatars are images; a PDF profile picture is not a thing.
            assert!(extension_for("application/pdf", false).is_err());
        }

        #[test]
        fn refuses_anything_else() {
            for mime in [
                "application/octet-stream",
                "application/x-msdownload",
                "text/html",
                "image/svg+xml", // scriptable, so not an accepted image here
                "",
            ] {
                assert!(
                    extension_for(mime, true).is_err(),
                    "{mime:?} must be refused"
                );
            }
        }

        #[test]
        fn does_not_match_on_a_prefix_or_parameters() {
            // A permissive `starts_with` check would let these through.
            for mime in ["image/png; charset=utf-8", "image/pngx", " image/png"] {
                assert!(
                    extension_for(mime, true).is_err(),
                    "{mime:?} must be refused"
                );
            }
        }

        #[test]
        fn is_case_sensitive_like_the_signed_header() {
            // The mapped type is signed into the URL, so the browser must send this exact
            // string. Accepting a different casing here would sign one and send another.
            assert!(extension_for("IMAGE/PNG", true).is_err());
        }
    }
}
