use actix_web::{post, web, Responder, HttpResponse};
use crate::ai_prompts::chatbot_letter::chat_generate_with_data;
use crate::ai_prompts::content_generators::form_generator;
// use crate::models::vectors_input::VectorsInput;

use serde::Deserialize;

#[derive(Deserialize)]
struct QuestionAnswer {
    questions: Vec<String>,  
    answers: Vec<String>,  
}


#[derive(Deserialize)]
struct FormDetails {
    responses:Vec<String>,
}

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
            HttpResponse::InternalServerError().body(format!("Error: {}", e))
        }
    }
}


// Handler function to process the incoming vectors
#[post("/form_response")]
async fn process_form(data: web::Json<FormDetails>) -> impl Responder {
    // Extract the questions and answers from the incoming request
    let responses = data.responses.clone();

    // Call the chat_generate function with the provided questions and answers
    match form_generator(responses).await {
        Ok(response_content) => {
            // Return the generated content as a response

            HttpResponse::Ok().json(response_content)
        }
        Err(e) => {
            // If there was an error, return a 500 Internal Server Error
            HttpResponse::InternalServerError().body(format!("Error: {}", e))
        }
    }
}