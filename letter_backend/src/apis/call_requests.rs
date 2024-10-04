

use actix_web::{post, web, Responder, HttpResponse};
use crate::ai_prompts::chatbot_letter::chat_generate_with_data;
use crate::ai_prompts::content_generators::form_generator;
use crate::ai_prompts::coversation_converter::values_generator;
use serde_json::json;
use crate::models:: letter_objects::{FormDetails,QuestionAnswer};

// Handler function to process the incoming vectors
#[post("/chatbot_letter")]
async fn process_vectors(data: web::Json<QuestionAnswer>) -> impl Responder {
    // Extract the questions and answers from the incoming request
    let questions = data.questions.clone();
    let answers = data.answers.clone();

    // Call the chat_generate function with the provided questions and answers
    match chat_generate_with_data(questions, answers).await {
        Ok(response_content) => {
            // Return the generated content as a response
            HttpResponse::Ok().body(response_content)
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
// Handler function to process form
#[post("/form_response")]
async fn process_form(data: web::Json<FormDetails>) -> impl Responder {
    // Extract the form details to vector
    let responses: Vec<&str> = data.to_vector();

    // Call the chat_generate function with the provided questions and answers
    match form_generator(responses).await {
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


// Handler function to process form
#[post("/chatbot_letter_generate")]
async fn question_answer_output(data: web::Json<QuestionAnswer>) -> impl Responder {
    // Extract the questions and answers from the incoming request
    let questions = data.questions.clone();
    let answers = data.answers.clone();

    match values_generator(questions, answers).await {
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