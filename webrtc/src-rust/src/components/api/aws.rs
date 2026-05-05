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

fn map_place_type(place: &aws_sdk_location::types::Place) -> PlaceType {
    PlaceType {
        country: place.country().map(|s| s.to_string()),
        region: place.region().map(|s| s.to_string()),
        sub_region: place.sub_region().map(|s| s.to_string()),
        municipality: place.municipality().map(|s| s.to_string()),
        neighborhood: place.neighborhood().map(|s| s.to_string()),
        street: place.street().map(|s| s.to_string()),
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
    
    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = aws_sdk_location::Client::new(&config);

    // Get from environment variable or use default
    let place_index_name = std::env::var("AWS_PLACE_INDEX_NAME")
        .unwrap_or_else(|_| "MIL-OnlinePlaceIndex".to_string());

    match client
        .search_place_index_for_text()
        .index_name(place_index_name)
        .text(address)
        .max_results(1)
        .send()
        .await
    {
        Ok(output) => {
            let results = output.results();
            if let Some(first_result) = results.first() {
                if let Some(place) = first_result.place() {

                    if let Some(geometry) = place.geometry() {
                        let point = geometry.point();
                        if point.len() >= 2 {
                            let longitude = point[0];
                            let latitude = point[1];
                            
                            // Convert to geohash with precision 9 (~5m accuracy)
                            let coord = geohash::Coord { x: longitude, y: latitude };
                            let geohash_str = geohash::encode(coord, 9)
                                .unwrap_or_else(|_| String::from(""));
                            
                            return HttpResponse::Ok().json(GeocodeResponse {
                                latitude,
                                longitude,
                                label: map_place_type(place),
                                geohash: geohash_str,
                            });
                        }
                    }
                }
            }
            HttpResponse::NotFound().json(serde_json::json!({"error": "Address not found"}))
        }
        Err(e) => {
            eprintln!("Geocoding error: {:?}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({"error": "Geocoding failed"}))
        }
    }
}

