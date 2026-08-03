use actix_web::{web, HttpResponse};
use aws_config::meta::region::RegionProviderChain;
use aws_config::BehaviorVersion;
use aws_sdk_s3::{Client, presigning::PresigningConfig};
use std::time::Duration;
use serde::{Deserialize, Serialize};
use tracing::{debug, error, info};

use crate::components::errors::ApiError;
use crate::components::structs::auth::DocSigning;

/// Request body for file upload: MIME type (e.g. image/png).
/// Request body for file upload.
use crate::components::structs::aws::{GeocodeRequest, GeocodeResponse, PlaceType};
#[derive(Serialize, Deserialize, Debug)]
pub struct File {
    /// The MIME type of the file (e.g., "image/png").
    pub file_type: String,
}

#[derive(serde::Deserialize)]
struct NominatimAddress {
    country:       Option<String>,
    state:         Option<String>,
    region:        Option<String>, // PH: Nominatim sometimes uses this instead of `state`
    county:        Option<String>,
    city:          Option<String>,
    town:          Option<String>,
    municipality:  Option<String>,
    suburb:        Option<String>,
    neighbourhood: Option<String>,
    road:          Option<String>,
}

#[derive(serde::Deserialize)]
struct NominatimResult {
    lat:     String,
    lon:     String,
    address: NominatimAddress,
}

fn map_nominatim_address(addr: &NominatimAddress) -> PlaceType {
    PlaceType {
        country:      addr.country.clone(),
        region:       addr.state.clone().or_else(|| addr.region.clone()),
        sub_region:   addr.county.clone(),
        municipality: addr.city.clone()
            .or_else(|| addr.town.clone())
            .or_else(|| addr.municipality.clone()),
        neighborhood: addr.suburb.clone()
            .or_else(|| addr.neighbourhood.clone()),
        street:       addr.road.clone(),
    }
}

    
pub async fn get_upload_url(file: web::Json<File>) -> Result<HttpResponse, ApiError> {
    let file_type = &file.file_type;
    debug!(file_type, "get_upload_url request received");

    let ext = match file_type.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => "bin", // fallback
    };

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::defaults(BehaviorVersion::latest())
        .region(region_provider)
        .load()
        .await;
    let client = Client::new(&config);

    let bucket = "autodrafter";
    let key = format!("uploads/{}.{}", uuid::Uuid::new_v4(), ext);
    let expires = Duration::from_secs(300);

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
        "file_url": format!("https://{}.s3.amazonaws.com/{}", bucket, key)
    })))
}

/// Returns a presigned PUT URL and file key for pro bono document upload to the `autodrafter-document` bucket (10 min expiry).
pub async fn get_pro_bono_upload_url(file: web::Json<File>) -> Result<HttpResponse, ApiError> {
    debug!(file_type = %file.file_type, "get_pro_bono_upload_url request received");
    let file_type = &file.file_type;

    let ext = match file_type.as_str() {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => "bin", // fallback
    };

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::defaults(BehaviorVersion::latest())
        .region(region_provider)
        .load()
        .await;
    let client = Client::new(&config);

    let bucket = "autodrafter-document"; // Separate bucket for pro bono
    let key = format!("pro-bono-uploads/{}.{}", uuid::Uuid::new_v4(), ext);
    let expires = Duration::from_secs(600); // 10 minutes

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

/// Shared helper: returns a viewable URL for `key`. Uploads can now land on either S3
/// (an opaque key needing a presigned GET) or a Blossom server (already a full public
/// URL), so a `key` that's already an http(s) URL is returned unchanged. Used by both
/// the HTTP handler and the screening/affidavit workers.
pub async fn presign_document_key(key: &str) -> Result<String, String> {
    if key.starts_with("http://") || key.starts_with("https://") {
        return Ok(key.to_string());
    }

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::defaults(BehaviorVersion::latest())
        .region(region_provider)
        .load()
        .await;
    let client = Client::new(&config);
    let presign_cfg = PresigningConfig::expires_in(Duration::from_secs(600))
        .map_err(|e| e.to_string())?;
    client
        .get_object()
        .bucket("autodrafter-document")
        .key(key)
        .presigned(presign_cfg)
        .await
        .map(|p| p.uri().to_string())
        .map_err(|e| e.to_string())
}

/// Returns a presigned GET URL for a document in `autodrafter-document` by key (10 min expiry).
pub async fn sign_url(key_file: web::Json<DocSigning>) -> Result<HttpResponse, ApiError> {
    let url = presign_document_key(&key_file.key_file).await.map_err(|e| {
        error!(error = %e, "failed to sign document url");
        ApiError::Internal("Failed to generate document URL".into())
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "url": url })))
}
pub async fn get_geocode_address(request: web::Json<GeocodeRequest>) -> Result<HttpResponse, ApiError> {
    let address = &request.address;
    info!(address, "[GEOCODE] request received");

    let client = reqwest::Client::new();
    let response = client
        .get("https://nominatim.openstreetmap.org/search")
        .query(&[
            ("format",         "json"),
            ("q",              address.as_str()),
            ("limit",          "1"),
            ("addressdetails", "1"),
        ])
        .header("User-Agent", "MIL-Online/1.0 (dev1@main-org.example)")
        .send()
        .await;

    match response {
        Ok(resp) => match resp.json::<Vec<NominatimResult>>().await {
            Ok(results) if !results.is_empty() => {
                let result    = &results[0];
                let latitude:  f64 = result.lat.parse().unwrap_or(0.0);
                let longitude: f64 = result.lon.parse().unwrap_or(0.0);
                let coord = geohash::Coord { x: longitude, y: latitude };
                let geohash_str = geohash::encode(coord, 9).unwrap_or_default();
                debug!(latitude, longitude, geohash = %geohash_str, "[GEOCODE] success");
                Ok(HttpResponse::Ok().json(GeocodeResponse {
                    latitude,
                    longitude,
                    label:   map_nominatim_address(&result.address),
                    geohash: geohash_str,
                }))
            }
            Ok(_) => Err(ApiError::NotFound("Address not found".into())),
            Err(err) => {
                error!(error = ?err, "[GEOCODE] parse error");
                Err(ApiError::Upstream("Failed to parse geocoding response".into()))
            }
        },
        Err(err) => {
            error!(error = ?err, "[GEOCODE] request error");
            Err(ApiError::Upstream("Geocoding request failed".into()))
        }
    }
}

