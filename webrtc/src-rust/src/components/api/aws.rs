use actix_web::{web, HttpResponse};
use aws_config::meta::region::RegionProviderChain;
use aws_sdk_s3::{Client, presigning::PresigningConfig};
use std::time::Duration;
use serde::{Deserialize, Serialize};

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

    
pub async fn get_upload_url(file: web::Json<File>) -> HttpResponse {
    let file_type = &file.file_type;
    println!("file_type: {}", file_type);
    
    let ext = match file_type.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => "bin", // fallback
    };

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = Client::new(&config);

    let bucket = "autodrafter";
    let key = format!("uploads/{}.{}", uuid::Uuid::new_v4(), ext);
    let expires = Duration::from_secs(300);

    let presign_cfg = match PresigningConfig::expires_in(expires) {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };
    let presigned_req = match client.put_object().bucket(bucket).key(&key).content_type(file_type).presigned(presign_cfg).await {
        Ok(r) => r,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_url": format!("https://{}.s3.amazonaws.com/{}", bucket, key)
    }))
}

/// Returns a presigned PUT URL and file key for affidavit document upload to 'autodrafter-document/affidavit-uploads/' (10 min expiry).
pub async fn get_affidavit_upload_url(file: web::Json<File>) -> HttpResponse {
    println!("Received affidavit upload request: {:?}", file);
    let file_type = &file.file_type;

    let ext = match file_type.as_str() {
        "application/pdf" => "pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => "docx",
        _ => "bin",
    };

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = Client::new(&config);

    let bucket = "autodrafter-document";
    let key = format!("affidavit-uploads/{}.{}", uuid::Uuid::new_v4(), ext);
    let expires = Duration::from_secs(600);

    let presign_cfg = match PresigningConfig::expires_in(expires) {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };
    let presigned_req = match client.put_object().bucket(bucket).key(&key).content_type(file_type).presigned(presign_cfg).await {
        Ok(r) => r,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    }))
}

/// Returns a presigned PUT URL and file key for pro bono document upload to the `autodrafter-document` bucket (10 min expiry).
pub async fn get_pro_bono_upload_url(file: web::Json<File>) -> HttpResponse {
    println!("Received pro_bono upload request: {:?}", file);
    let file_type = &file.file_type;
    
    let ext = match file_type.as_str() {
        "application/pdf" => "pdf",
        _ => "bin", // fallback
    };

    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = Client::new(&config);

    let bucket = "autodrafter-document"; // Separate bucket for pro bono
    let key = format!("pro-bono-uploads/{}.{}", uuid::Uuid::new_v4(), ext);
    let expires = Duration::from_secs(600); // 10 minutes

    let presign_cfg = match PresigningConfig::expires_in(expires) {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };
    let presigned_req = match client.put_object().bucket(bucket).key(&key).content_type(file_type).presigned(presign_cfg).await {
        Ok(r) => r,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    }))
}

/// Returns a presigned PUT URL and file key for selfie upload to 'autodrafter-document/selfie-uploads/' (10 min expiry).
pub async fn get_selfie_upload_url(_file: web::Json<File>) -> HttpResponse {
    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = Client::new(&config);

    let bucket = "autodrafter-document";
    let key = format!("selfie-uploads/{}.jpg", uuid::Uuid::new_v4());
    let expires = Duration::from_secs(600);

    let presign_cfg = match PresigningConfig::expires_in(expires) {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };
    let presigned_req = match client.put_object().bucket(bucket).key(&key).content_type("image/jpeg").presigned(presign_cfg).await {
        Ok(r) => r,
        Err(e) => return HttpResponse::InternalServerError().json(serde_json::json!({ "error": e.to_string() })),
    };

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    }))
}

/// Shared helper: returns a presigned GET URL for `key` in the `autodrafter-document`
/// bucket (10 min expiry). Used by both the HTTP handler and the screening worker.
pub async fn presign_document_key(key: &str) -> Result<String, String> {
    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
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
pub async fn sign_url(key_file: web::Json<DocSigning>) -> HttpResponse {
    match presign_document_key(&key_file.key_file).await {
        Ok(url) => HttpResponse::Ok().json(serde_json::json!({ "url": url })),
        Err(e)  => HttpResponse::InternalServerError().body(e),
    }
}
pub async fn get_geocode_address(request: web::Json<GeocodeRequest>) -> HttpResponse {
    let address = &request.address;
    println!("[GEOCODE] Request received for: {}", address);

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
                println!("[GEOCODE] Success: lat={:.6} lon={:.6} geohash={}", latitude, longitude, geohash_str);
                HttpResponse::Ok().json(GeocodeResponse {
                    latitude,
                    longitude,
                    label:   map_nominatim_address(&result.address),
                    geohash: geohash_str,
                })
            }
            Ok(_) => HttpResponse::NotFound().json(
                serde_json::json!({ "error": "Address not found" })
            ),
            Err(err) => {
                eprintln!("Geocoding parse error: {:?}", err);
                HttpResponse::InternalServerError().json(
                    serde_json::json!({ "error": "Failed to parse geocoding response" })
                )
            }
        },
        Err(err) => {
            eprintln!("Geocoding error: {:?}", err);
            HttpResponse::InternalServerError().json(
                serde_json::json!({ "error": "Geocoding request failed" })
            )
        }
    }
}

