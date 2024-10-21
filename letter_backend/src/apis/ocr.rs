use actix_web::{web, App, HttpResponse, HttpServer, Responder, Error};
use actix_multipart::Multipart;
use futures_util::stream::StreamExt as _;
use std::io::Write;
use actix_web::post;
use crate::ocr::ocr_reader::ocr_converter;
use tempfile::NamedTempFile;

///
/// 
/// Sample post usage:
/// {
/// "date": "October 24, 2024",
/// "opponent": "Stephen Lewis",
/// "opponent_details": "San Nicolas, Pasig",
///"legal_concern": "Workplace Harassment",
///"sender": "Atty. main-dev D. main-dev",
///"client": "Nica Rebadmoia",
///"client_details": "Mandaluyong",
///"amount_involve":"20000",
///"concern": "Stephen Lewis has continuously engaged in abusive behavior towards me at the workplace over the past few months. His actions include making demeaning and offensive remarks about my appearance, such as commenting on my body inappropriately in front of other employees. He has also sent me unsolicited messages outside of work hours that are unprofessional and harassing in nature. Furthermore, Stephen has made several unwanted advances, which I have explicitly rejected, but he persists in making me uncomfortable. His behavior escalated when I reported the incidents to management, as he retaliated by spreading false rumors about my work performance and character. These actions have created a hostile work environment, making it difficult for me to perform my duties and causing me emotional distress."
///}
///
/// 
#[post("/ocr_audio")]
async fn process_ocr(mut payload: Multipart) -> Result<HttpResponse, Error> {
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

    // Call the OCR reader function
    match ocr_converter(temp_file_path) {
        Ok(text) => Ok(HttpResponse::Ok().body(text)),
        Err(e) => Ok(HttpResponse::InternalServerError().body(e)),
    }
}