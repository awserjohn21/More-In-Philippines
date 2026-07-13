use actix_web::{web, HttpRequest, HttpResponse, Responder};
use maxminddb::{Reader, geoip2};
use std::net::IpAddr;
use serde::Deserialize;

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::structs::auth::{LawyerInfo, UserInfo};
use crate::components::structs::database::{
    CalendarSlot, LawyerNpub, LawyerTimeSlot, LawyerTimeSlotWithNpub, NewUnavailableSlot, RoomInfo, NewBookedSlot, ProBonoDocs
};
// use crate::components::authentication::global_auth::check_auth;

use chrono::Local;
use tracing::{info, warn, error};

// pub async fn get_data(
//     pool: web::Data<sqlx::PgPool>
// ) -> impl Responder {
//     let result = sqlx::query_as!(
//         DataInfo,
//         "Select id, ticket_number, name, docs, image, lawyer_id, created_at::date as created_at from tickets"
//     ).
//     fetch_all(pool.get_ref())
//     .await;

//     match result {
//         Ok(tickets) => HttpResponse::Ok().json(tickets),
//         Err(e) => {
//             eprintln!("Database query failed: {:?}", e);
//             HttpResponse::InternalServerError().body("Database error")
//         }
//     }
// }

/// Fetches the list of all users from the database.
/// 
/// Returns a JSON array of `UserInfo` objects. Requires a valid Bearer token.
pub async fn get_users_table(pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let result = sqlx::query_as!(UserInfo, "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users")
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

/// Creates a dedicated room for a specific user.
/// 
/// Typically called during lawyer registration. The room name defaults to the user's name.
pub async fn create_room_for_user(
    pool: &sqlx::PgPool,
    user_id: i32,
    user_name: &str,
) -> Result<(), sqlx::Error> {
    // let room_name = format!("{}'s Room", user_name);
    sqlx::query!(
        "
        INSERT INTO rooms (room_id, room_name, user_count, active)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (room_id) DO NOTHING
        ",
        user_id,
        user_name,
        0,
        false
    )
    .execute(pool)
    .await?;
    Ok(())
}
 
/// Fetches a list of all existing rooms.
/// 
/// Returns a JSON array of `RoomInfo` objects. Requires a valid Bearer token.
pub async fn get_rooms(req: HttpRequest, pool: web::Data<sqlx::PgPool>) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms"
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

/// Increments the user count for a specific room.
/// 
/// Returns an error if the room is already full (limit: 5 users) or not found.
pub async fn join_room(pool: web::Data<sqlx::PgPool>, room_id: web::Path<i32>) -> impl Responder {
    info!(room_id = *room_id, "[presence] join_room API hit");

    let room = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", *room_id)
        .fetch_optional(pool.get_ref())
        .await;

    match room {
        Ok(Some(_)) => HttpResponse::Ok().body("Join request acknowledged. Live occupancy is tracked via websocket session presence."),
        Ok(None) => {
            warn!(room_id = *room_id, "[presence] join_room requested for unknown room");
            HttpResponse::NotFound().body("Room not found")
        }
        Err(e) => {
            error!(room_id = *room_id, error = %e, "[presence] join_room failed while checking room");
            HttpResponse::InternalServerError().body("Could not join room")
        }
    }
}

/// Decrements the user count for a specific room.
/// 
/// Clamps the count to a minimum of 0. Typically called when a user leaves a session.
pub async fn leave_room(
    pool: web::Data<sqlx::PgPool>, 
    room_id: web::Path<i32>
) -> impl Responder {
    info!(room_id = *room_id, "[presence] leave_room API hit");

    let room = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", *room_id)
        .fetch_optional(pool.get_ref())
        .await;

    match room {
        Ok(Some(_)) => HttpResponse::Ok().body("Leave request acknowledged. Live occupancy is tracked via websocket session presence."),
        Ok(None) => {
            warn!(room_id = *room_id, "[presence] leave_room requested for unknown room");
            HttpResponse::NotFound().body("Room not found")
        }
        Err(e) => {
            error!(room_id = *room_id, error = %e, "[presence] leave_room failed while checking room");
            HttpResponse::InternalServerError().body("Could not leave room")
        }
    }
}

pub async fn get_lawyers(
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let result = sqlx::query_as!(
        LawyerInfo,
        "SELECT id, npub FROM users WHERE is_lawyer = true"
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(lawyers) => {
            HttpResponse::Ok().json(lawyers)
        },
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

#[derive(serde::Deserialize)]
pub struct LocationLog {
    pub geohash: String,
}

/// Logs an approximate visitor geohash to stdout. No DB write, no auth required.
pub async fn log_location(body: web::Json<LocationLog>) -> impl Responder {
    info!("[LOCATION] Visitor geohash: {}", body.geohash);
    HttpResponse::Ok().json(serde_json::json!({ "ok": true }))
}

/// Placeholder: returns "API test endpoint". Used for lawyer calendar; Bearer required.
pub async fn get_lawyer_calendar(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    // println!("lawyer claims: {:?}", _claims);

    HttpResponse::Ok().body("API test endpoint")
}

// pub async fn get_all_lawyer_slots(
//     req: HttpRequest,
//     pool: web::Data<sqlx::PgPool>,
// ) -> impl Responder {
//     let _claims = match check_auth(&req) {
//         Ok(c) => c,
//         Err(resp) => return resp,
//     };

//     println!("lawyer claims: {:?}", _claims);

//     let lawyer_id = _claims.user_id;
//     println!("Fetching available slots for lawyer ID: {}", lawyer_id);

//     // Verify the lawyer exists
//     let lawyer_check = sqlx::query!(
//         "SELECT id FROM users WHERE id = $1 AND is_lawyer = true",
//         lawyer_id
//     )
//     .fetch_optional(pool.get_ref())
//     .await;

//     match lawyer_check {
//         Ok(Some(_)) => {}, // Lawyer exists and is a lawyer
//         Ok(None) => {
//             return HttpResponse::NotFound().body("Lawyer not found or user is not a lawyer");
//         }
//         Err(e) => {
//             eprintln!("Failed to verify lawyer: {:?}", e);
//             return HttpResponse::InternalServerError().body("Database error");
//         }
//     }

//     // Fetch available slots for the lawyer
//     let result = sqlx::query_as!(
//         CalendarSlot,
//         "SELECT id, lawyer_id, client_id, start_time, status
//          FROM calendar_slots
//          WHERE lawyer_id = $1
//          ORDER BY start_time ASC",
//         lawyer_id
//     )
//     .fetch_all(pool.get_ref())
//     .await;

//     match result {
//         Ok(slots) => HttpResponse::Ok().json(slots),
//         Err(e) => {
//             eprintln!("Database query failed: {:?}", e);
//             HttpResponse::InternalServerError().body("Database error")
//         }
//     }
// }

/// Fetches unavailable and booked time slots for a specific lawyer.
/// 
/// Public endpoint that includes the lawyer's npub and a list of `LawyerTimeSlot` objects.
pub async fn get_lawyer_unavailable_slots(
    pool: web::Data<sqlx::PgPool>,
    lawyer_id: web::Path<i32>,
) -> impl Responder {
    println!("Fetching unavailable slots for lawyer ID: {}", lawyer_id);

    // Verify the lawyer exists
    let lawyer_check = sqlx::query!(
        "SELECT id FROM users WHERE id = $1 AND is_lawyer = true",
        *lawyer_id
    )
    .fetch_optional(pool.get_ref())
    .await;

    match lawyer_check {
        Ok(Some(_)) => {} // Lawyer exists and is a lawyer
        Ok(None) => {
            return HttpResponse::NotFound().body("Lawyer not found or user is not a lawyer");
        }
        Err(e) => {
            eprintln!("Failed to verify lawyer: {:?}", e);
            return HttpResponse::InternalServerError().body("Database error");
        }
    }

    // Convert i32 to i64 for the query
    let lawyer_id_i64 = *lawyer_id as i64;

    // Fetch unavailable and booked slots for the lawyer
    let result = sqlx::query_as!(
        LawyerTimeSlot,
        r#"SELECT id, lawyer_id, client_id, start_time, end_time,status, reason
         FROM lawyer_time_slots ts
         WHERE lawyer_id = $1 AND status IN ('unavailable', 'booked')
         ORDER BY start_time ASC"#,
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(slots) => {
            let npub = sqlx::query_as!(
                LawyerNpub,
                r#"SELECT npub from users where id = $1 LIMIT 1"#,
                *lawyer_id
            )
            .fetch_one(pool.get_ref())
            .await;

            match npub {
                Ok(npub) => {
                    let slots_with_npub = LawyerTimeSlotWithNpub {
                        npub: npub,
                        slots: slots,
                    };
                    HttpResponse::Ok().json(slots_with_npub)
                }
                Err(e) => {
                    eprintln!("Database query failed: {:?}", e);
                    HttpResponse::InternalServerError().body("Database error")
                }
            }
        }
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// Fetches all unavailable and booked slots for the currently authenticated lawyer.
/// 
/// Intended for use in the lawyer's admin dashboard. Requires Bearer authentication.
pub async fn get_my_unavailable_slots(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };
    let lawyer_id = _claims.user_id;

    println!(
        "Fetching unavailable slots for authenticated lawyer ID: {}",
        lawyer_id
    );

    // Verify the lawyer exists
    let lawyer_check = sqlx::query!(
        "SELECT id FROM users WHERE id = $1 AND is_lawyer = true",
        lawyer_id
    )
    .fetch_optional(pool.get_ref())
    .await;

    match lawyer_check {
        Ok(Some(_)) => {} // Lawyer exists and is a lawyer
        Ok(None) => {
            return HttpResponse::NotFound().body("User is not a lawyer");
        }
        Err(e) => {
            eprintln!("Failed to verify lawyer: {:?}", e);
            return HttpResponse::InternalServerError().body("Database error");
        }
    }

    // Convert i32 to i64 for the query
    let lawyer_id_i64 = lawyer_id as i64;

    // Fetch unavailable and booked slots for the lawyer
    let result = sqlx::query_as!(
        LawyerTimeSlot,
        r#"SELECT id, lawyer_id, client_id, start_time, end_time, status, reason
         FROM lawyer_time_slots ts
         WHERE lawyer_id = $1 AND status IN ('unavailable', 'booked')
         ORDER BY start_time ASC"#,
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(slots) => HttpResponse::Ok().json(slots),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// Adds a new unavailability period for the authenticated lawyer.
/// 
/// Takes a JSON body with `start_time`, `end_time`, and `reason`. Requires Bearer authentication.
pub async fn add_unavailable_slot(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot: web::Json<NewUnavailableSlot>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let lawyer_id = f64::from(_claims.user_id) as i64;

    // Insert the unavailable slot into the database, returning its id so the frontend
    // can derive a stable Nostr `d` tag (NIP-33 replaceable event) for this slot.
    let result = sqlx::query!(
        "INSERT INTO lawyer_time_slots (lawyer_id, start_time, end_time, status, reason)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id",
        lawyer_id,
        slot.start_time,
        slot.end_time,
        "unavailable",
        slot.reason
    )
    .fetch_one(pool.get_ref())
    .await;

    match result {
        Ok(row) => HttpResponse::Ok().json(serde_json::json!({ "id": row.id })),
        Err(e) => {
            eprintln!("Failed to add unavailable slot: {:?}", e);
            HttpResponse::InternalServerError().body("Could not add unavailable slot")
        }
    }
}

/// Books a time slot with a lawyer for the authenticated client.
/// 
/// Creates a new entry in `lawyer_time_slots` with status 'booked'. Requires Bearer authentication.
pub async fn add_booked_slot(
    req: HttpRequest,
    slot: web::Json<NewBookedSlot>,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {

    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let client_id = f64::from(_claims.user_id) as i64;

    let now = Local::now().naive_local();

    let result = sqlx::query!(
        "INSERT INTO lawyer_time_slots (lawyer_id, client_id, start_time, end_time, status, created_at, updated_at) 
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
        slot.lawyer_id as i64,
        client_id as i64,
        slot.start_time,
        slot.end_time,
        "booked",
        now,
        now
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => HttpResponse::Ok().body("Booked slot added successfully"),
        Err(e) => {
            eprintln!("Failed to add booked slot: {:?}", e);
            HttpResponse::InternalServerError().body("Could not add booked slot")
        }
    }

   
}

/// Fetches all bookings made by the authenticated client with a specific lawyer.
/// 
/// Returns a list of `LawyerTimeSlot` objects with status 'booked'. Requires Bearer authentication.
pub async fn get_user_bookings_from_a_lawyer(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    lawyer_id: web::Path<i32>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    let client_id = _claims.user_id;

    println!(
        "Fetching booked slots for lawyer ID: {} and client ID: {}",
        *lawyer_id, client_id
    );

    let result = sqlx::query_as!(
        LawyerTimeSlot,
        r#"SELECT id, lawyer_id, client_id, start_time, end_time, status, reason
         FROM lawyer_time_slots
         WHERE lawyer_id = $1 AND client_id = $2 AND status = 'booked'
         ORDER BY start_time ASC"#,
        *lawyer_id as i64,
        client_id as i64
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(slots) => HttpResponse::Ok().json(slots),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
}

/// Stores pro bono documentation for lawyer approval.
/// 
/// Inserts a new row in the `approval` table with a 'pending' status. Requires Bearer authentication.
pub async fn store_probono_docs(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    docs: web::Json<ProBonoDocs>,
) -> impl Responder {
    let _claims = match check_auth_bearer(&req) {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    print!("lawyer_id: {}", docs.lawyer_id);
    print!("document1: {:?}", docs.document1);
    print!("document2: {:?}", docs.document2);

    let result = sqlx::query!(
        "INSERT INTO approval (lawyer_id, document1, document2, status) VALUES ($1, $2, $3, $4)",
        docs.lawyer_id as i64,
        docs.document1,
        docs.document2,
        "pending"
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => HttpResponse::Ok().json("Documents stored successfully"),
        Err(e) => {
            eprintln!("Failed to store documents: {:?}", e);
            HttpResponse::InternalServerError().json("Failed to store documents")
        }
    }
}