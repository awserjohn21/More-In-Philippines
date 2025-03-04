use actix_web::{HttpResponse, Responder, post};
use uuid::Uuid;

#[post("/api/create-session")]
pub async fn create_session()-> impl Responder{
    let session_id: String = Uuid::new_v4().to_string();
    HttpResponse::Ok().body(session_id)
}