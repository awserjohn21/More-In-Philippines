

use crate::agents::pleading_agents::fact_generator::facts_generator;
use crate::models::auto_drafter_object::FormDetails;
use actix_web::{post, web, HttpResponse, Responder};
use serde_json::json;

// Handler function to process form in Pleadings
#[post("/form_response")]

async fn pleadings_form(data: web::Json<FormDetails>) -> impl Responder {
    // Call the chat_generate function with the provided questions and answers
    match facts_generator(&data).await {
        Ok(response_content) => {
            // Return the generated content as a response

            HttpResponse::Ok().json(response_content)
        }
        Err(e) => {
            // If there was an error, return a 500 Internal Server Error
            let error_response = json!({
                "Error": e.to_string()
            });

            HttpResponse::InternalServerError().json(error_response)
        }
    }
}
