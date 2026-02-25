use actix_web::{web, HttpResponse};
use aws_config::meta::region::RegionProviderChain;
use aws_sdk_s3::{Client, presigning::PresigningConfig};
use std::time::Duration;
use serde::{Deserialize, Serialize};

use crate::components::structs::auth::DocSigning;

/// Request body for file upload: MIME type (e.g. image/png).
/// Request body for file upload.
#[derive(Serialize, Deserialize, Debug)]
pub struct File {
    /// The MIME type of the file (e.g., "image/png").
    pub file_type: String,
}

/// Returns a presigned PUT URL and final file URL for profile/images upload to the `autodrafter` S3 bucket (5 min expiry).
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

    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        // .content_disposition("inline")
        .presigned(PresigningConfig::expires_in(expires).unwrap())
        .await
        .unwrap();

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_url": format!("https://{}.s3.amazonaws.com/{}", bucket, key)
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

    let presigned_req = client
        .put_object()
        .bucket(bucket)
        .key(&key)
        .content_type(file_type)
        .presigned(PresigningConfig::expires_in(expires).unwrap())
        .await
        .unwrap();

    HttpResponse::Ok().json(serde_json::json!({
        "upload_url": presigned_req.uri().to_string(),
        "file_key": key
    }))
}

/// Returns a presigned GET URL for a document in `autodrafter-document` by key (10 min expiry).
pub async fn sign_url (key_file: web::Json<DocSigning>) -> HttpResponse {
    
    let region_provider = RegionProviderChain::default_provider().or_else("ap-southeast-1");
    let config = aws_config::from_env().region(region_provider).load().await;
    let client = Client::new(&config);
    
    let bucket = "autodrafter-document";
    let key = &key_file.key_file;
    let expires = Duration::from_secs(600);

    let presign_cfg = match PresigningConfig::expires_in(expires) {
        Ok(cfg) => cfg,
        Err(e) => return HttpResponse::InternalServerError().body(e.to_string()),
    };

    let presigned = match client
        .get_object()
        .bucket(bucket)
        .key(key) // ✅ pass &String, not &&String
        .presigned(presign_cfg)
        .await
    {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e.to_string()),
    };

    HttpResponse::Ok().json(serde_json::json!({
        "url": presigned.uri().to_string()
    }))
}
