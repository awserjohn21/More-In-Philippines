use actix_web::{post, web, HttpResponse};
use aws_config::meta::region::RegionProviderChain;
use aws_sdk_s3::{Client, presigning::PresigningConfig};
use std::time::Duration;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug)]
pub struct File {
    pub file_type: String,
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
