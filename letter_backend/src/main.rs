mod ai_prompts;
mod apis;
use apis::call_requests::{process_vectors,process_form};
use actix_web::{ App, HttpServer};


#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| {
        App::new()
            .service(process_vectors)
            .service(process_form)
    })
    .bind(("127.0.0.1", 8080))?
    .run()
    .await
}