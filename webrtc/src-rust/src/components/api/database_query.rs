use actix_web::{web, HttpResponse, Responder};


use crate::components::structs::admin::UserInfo; 

pub async fn get_users_table(
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let result = sqlx::query_as!(
        UserInfo,
        "SELECT id, name, email FROM users"
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(users) => HttpResponse::Ok().json(users),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}