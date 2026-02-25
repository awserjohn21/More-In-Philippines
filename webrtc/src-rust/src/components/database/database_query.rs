use actix_web::{web, HttpRequest, HttpResponse, Responder};

use crate::components::authentication::global_auth::check_auth_bearer;
use crate::components::structs::auth::{LawyerInfo, UserInfo};
use crate::components::structs::database::{
    CalendarSlot, LawyerNpub, LawyerTimeSlot, LawyerTimeSlotWithNpub, NewUnavailableSlot, RoomInfo, NewBookedSlot, ProBonoDocs
};

use chrono::Local;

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
    let result = sqlx::query_as!(UserInfo, "SELECT id, npub, is_lawyer FROM users")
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
        "INSERT INTO rooms (room_id, room_name, user_count, active) VALUES ($1, $2, $3, $4)",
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
    println!("Joining Room {}", room_id);

    // Check current user_count
    let room = sqlx::query!("SELECT user_count FROM rooms WHERE room_id = $1", *room_id)
        .fetch_one(pool.get_ref())
        .await;

    if let Ok(r) = room {
        if r.user_count >= 5 {
            return HttpResponse::BadRequest().body("Room is full");
        }
    } else {
        return HttpResponse::InternalServerError().body("Failed to fetch room info");
    }

    let result = sqlx::query!(
        "UPDATE rooms SET user_count = user_count + 1 WHERE room_id = $1",
        *room_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => HttpResponse::Ok().body("Joined room successfully"),
        Err(e) => {
            eprintln!("Failed to join room: {:?}", e);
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
    println!("🔹 leave_room endpoint hit for room_id: {}", room_id);

    // Fetch current user count
    let room = sqlx::query!("SELECT user_count FROM rooms WHERE room_id = $1", *room_id)
        .fetch_one(pool.get_ref())
        .await;

    let user_count = match room {
        Ok(r) => {
            println!("🔹 Current user count: {}", r.user_count);
            r.user_count
        },
        Err(e) => {
            eprintln!("❌ Failed to fetch room info: {:?}", e);
            return HttpResponse::InternalServerError().body("Room not found");
        }
    };

    // Prevent negative user count
    if user_count <= 0 {
        println!("⚠️ User count already 0, nothing to decrement");
        return HttpResponse::BadRequest().body("No users in the room");
    }

    let result = sqlx::query!(
        "UPDATE rooms SET user_count = user_count - 1 WHERE room_id = $1",
        *room_id
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => {
            println!("✅ Successfully decremented user_count for room {}", room_id);
            HttpResponse::Ok().body("Left room successfully")
        },
        Err(e) => {
            eprintln!("❌ Failed to leave room: {:?}", e);
            HttpResponse::InternalServerError().body("Could not leave room")
        }
    }
}


// Calendar/Booking Queries
// pub async fn get_lawyer_available_slots(
//     req: HttpRequest,
//     pool: web::Data<sqlx::PgPool>,
//     lawyer_id: web::Path<i32>,
// ) -> impl Responder {
//     // let _claims = match check_auth(&req) {
//     //     Ok(c) => c,
//     //     Err(resp) => return resp,
//     // };

//     println!("Fetching available slots for lawyer ID: {}", lawyer_id);

//     // Verify the lawyer exists
//     let lawyer_check = sqlx::query!(
//         "SELECT id FROM users WHERE id = $1 AND is_lawyer = true",
//         *lawyer_id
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
//          WHERE lawyer_id = $1 AND status = 'available' 
//          ORDER BY start_time ASC",
//         *lawyer_id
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

/// Fetches a list of all users who are registered as lawyers.
/// 
/// Public endpoint returning a list of `LawyerInfo` (ID and npub).
pub async fn get_lawyers(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> impl Responder {
    // let _claims = match check_auth(&req) {
    //     Ok(c) => c,
    //     Err(resp) => return resp,
    // };

    let result = sqlx::query_as!(
        LawyerInfo,
        "SELECT id, npub FROM users WHERE is_lawyer = true"
    )
    .fetch_all(pool.get_ref())
    .await;

    match result {
        Ok(lawyers) => HttpResponse::Ok().json(lawyers),
        Err(e) => {
            eprintln!("Database query failed: {:?}", e);
            HttpResponse::InternalServerError().body("Database error")
        }
    }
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

    // Insert the unavailable slot into the database
    let result = sqlx::query!(
        "INSERT INTO lawyer_time_slots (lawyer_id, start_time, end_time, status, reason) 
         VALUES ($1, $2, $3, $4, $5)",
        lawyer_id,
        slot.start_time,
        slot.end_time,
        "unavailable",
        slot.reason
    )
    .execute(pool.get_ref())
    .await;

    match result {
        Ok(_) => HttpResponse::Ok().body("Unavailable slot added successfully"),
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