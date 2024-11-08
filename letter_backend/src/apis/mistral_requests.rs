use actix_web::{HttpResponse, Error, web};
use actix_multipart::Multipart;
use futures_util::stream::StreamExt as _;
use std::io::Write;
use actix_web::post;
use crate::mistral_phi::phi3v::analyze_image;
use crate::mistral_phi::phi3::generate_text;
use tempfile::NamedTempFile;

#[post("/phi3v")]
async fn process_vision(mut payload: Multipart) -> Result<HttpResponse, Error> {
    // Create a temporary file for storing the uploaded image
    let mut temp_file = NamedTempFile::new()?;
    
    // Iterate over the multipart stream and write the file to the temp file
    while let Some(item) = payload.next().await {
        let mut field = item?;
        // Write chunks of the uploaded image to the temporary file
        while let Some(chunk) = field.next().await {
            let data = chunk?;
            temp_file.write_all(&data)?;
        }
    }

    // Get the path to the temporary file
    let temp_file_path = temp_file.path();

    // Call the image analysis function
    match analyze_image(temp_file_path).await {
        Ok(text) => Ok(HttpResponse::Ok().body(text)),
        Err(e) => Ok(HttpResponse::InternalServerError().body(format!("Error: {}", e))),
    }
}



#[post("/phi3")]
async fn generate_text_handler(payload: web::Json<String>) -> Result<HttpResponse, Error> {
    let prompt = payload.into_inner();

    match generate_text(&prompt).await {
        Ok(response) => Ok(HttpResponse::Ok().body(response)),
        Err(e) => Ok(HttpResponse::InternalServerError().body(format!("Error: {:?}", e))),
    }
}