mod ai_prompts;
mod apis;
mod models;
use apis::call_requests::{process_vectors,process_form,question_answer_output};
use actix_web::{ App, HttpServer};
use actix_cors::Cors;
use actix_web::{web, HttpResponse};

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        App::new()
        .wrap(Cors::permissive())
        .service(process_vectors)
        .service(process_form)
        .service(question_answer_output)
    })
    .bind(("0.0.0.0", 8080))?
    .run()
    .await
}