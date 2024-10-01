use actix_web::{post, web, Responder, HttpResponse};
use crate::ai_prompts::chatbot_letter::chat_generate_with_data;
use crate::ai_prompts::content_generators::form_generator;
use crate::ai_prompts::coversation_converter::values_generator;
// use crate::models::vectors_input::VectorsInput;

use serde::Deserialize;

#[derive(Deserialize)]
struct QuestionAnswer {
    questions: Vec<String>,  
    answers: Vec<String>,  
}


#[derive(Deserialize)]
struct FormDetails {    
    date_of_letter:String,
    receiver_name:String,
    receiver_details:String,
    subject_of_letter:String,
    sender:String,
    conforme:String,
    content:String,
}
impl FormDetails {
    fn to_vector(&self) -> Vec<String> {
        vec![
            self.date_of_letter.clone(),
            self.receiver_name.clone(),
            self.receiver_details.clone(),
            self.subject_of_letter.clone(),
            self.sender.clone(),
            self.conforme.clone(),
            self.content.clone(),
        ]
    }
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

// Handler function to process form
#[post("/form_response")]
async fn process_form(data: web::Json<FormDetails>) -> impl Responder {
    // Extract the questions and answers from the incoming request
    let responses = data.to_vector();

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


// Handler function to process form
#[post("/generated_output")]
async fn question_answer_output(data: web::Json<QuestionAnswer>) -> impl Responder {
    // Extract the questions and answers from the incoming request
    // Extract the questions and answers from the incoming request
    let questions = data.questions.clone();
    let answers = data.answers.clone();
    

    // Call the chat_generate function with the provided questions and answers
    match values_generator(questions, answers).await {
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
