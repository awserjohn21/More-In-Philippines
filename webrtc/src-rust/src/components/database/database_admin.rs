use actix_web::{web, HttpResponse, Responder, HttpRequest};

use crate::components::structs::auth::UserInfo; 
use crate::components::structs::database::{RoomInfo, DataInfo, RequestApproval};
use crate::components::authentication::global_auth::check_auth_bearer;



// Get User Info Authentication
pub async fn get_user_info(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let result = sqlx::query_as!(
        UserInfo,
        "SELECT id, npub, is_lawyer FROM users WHERE npub = $1",
        claims.sub
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(user) => HttpResponse::Ok().json(serde_json::json!({ "user": user })),
        Err(_) => HttpResponse::InternalServerError().body("User not found"),
    }
}


// Get User Room
pub async fn get_user_room(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms WHERE room_id = $1",
        claims.user_id
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(room) => HttpResponse::Ok().json(room),
        Err(_) => HttpResponse::InternalServerError().body("Room not found"),
    }
}


// Get Ticket Specific to User
pub async fn get_data(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>
) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    
    let result = sqlx::query_as!(
        DataInfo,
        "Select id, ticket_number, name, description, docs, image, lawyer_id, created_at::date as created_at from tickets WHERE lawyer_id = $1",
        claims.user_id
    ).
    fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(tickets) => HttpResponse::Ok().json(tickets),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

pub async fn fetch_approvals (
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>
) -> impl Responder {
    let claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    
    let result = sqlx::query_as!(
        RequestApproval,
        "Select id, lawyer_id, document1, document2, status, created_at::date as created_at, updated_at::date as updated_at from approval WHERE lawyer_id = $1",
        claims.user_id
    ).
    fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(approvals) => HttpResponse::Ok().json(approvals),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}


// Approve a lawyer's approval request
pub async fn approve_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let approval_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE approval SET status = 'approved', updated_at = NOW() WHERE id = $1",
        approval_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(res) if res.rows_affected() == 0 => {
            HttpResponse::NotFound().body("Approval request not found")
        }
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "message": "Approved" })),
        Err(e) => {
            eprintln!("Failed to approve request: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}


// Reject a lawyer's approval request
pub async fn reject_request(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    path: web::Path<i64>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let approval_id = path.into_inner();

    let result = sqlx::query!(
        "UPDATE approval SET status = 'rejected', updated_at = NOW() WHERE id = $1",
        approval_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(res) if res.rows_affected() == 0 => {
            HttpResponse::NotFound().body("Approval request not found")
        }
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({ "message": "Rejected" })),
        Err(e) => {
            eprintln!("Failed to reject request: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}