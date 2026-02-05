use actix_web::{web, HttpResponse};
use aws_config::meta::region::RegionProviderChain;
use aws_sdk_s3::{Client, presigning::PresigningConfig};
use std::time::Duration;
use serde::{Deserialize, Serialize};
use crate::components::structs::aws::{GeocodeRequest, GeocodeResponse, PlaceType};
#[derive(Serialize, Deserialize, Debug)]
pub struct File {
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

