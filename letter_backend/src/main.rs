mod ai_prompts;
mod apis;
mod models;
mod audio_processing;
use apis::call_requests::{process_vectors,process_form,question_answer_output,transcribe_audio_handler};
use actix_web::{ App, HttpServer};
use actix_cors::Cors;
use actix_web;

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        App::new()
            .wrap(Cors::permissive())
            .service(process_vectors)
            .service(process_form)
            .service(question_answer_output)
            .service(transcribe_audio_handler)
    })
    .bind(("0.0.0.0", 8080))?
    .run()
    .await
}

