use actix_web::{web, HttpRequest, HttpResponse, Responder};

use crate::components::authentication::calendar_task_guard::{
    authorize_calendar_event_edit, validate_assignee_is_paralegal, CalendarEventOwnership,
};
use crate::components::authentication::global_auth::{check_auth_bearer, claims_from_req};
use crate::components::errors::ApiError;
use crate::components::services::audit_log::{log_event, LogEventParams};
use crate::components::services::notifications::{
    create_notification, CreateNotificationParams, NotifType,
};
use crate::components::structs::auth::{Claims, LawyerInfo, LawyerWithSpecialization, UserInfo};
use crate::components::structs::database::{
    AdminCalendarEvent, AdminCalendarEventsQuery, ClientBookingWithLawyerNpub,
    DeclineBookingRequest, LawyerNpub, LawyerTimeSlot, LawyerTimeSlotWithClientNpub,
    LawyerTimeSlotWithNpub, NewAdminEventRequest, NewBookedSlot, NewTaskAssignmentRequest,
    NewUnavailableSlot, ProBonoDocs, RescheduleBookingRequest, RoomInfo, TaskStatusUpdateRequest,
    UpdateSlotRequest,
};
// use crate::components::authentication::global_auth::check_auth;

use tracing::{debug, error, info, warn};

/// `classid` for this module's `pg_advisory_xact_lock(classid, objid)` calls, with `objid` a
/// `lawyer_id`. Advisory keys share one database-wide namespace, so every feature claims its
/// ow n classid — 4_100 is `ADVISORY_LOCK_CLASS_AFFIDAVIT_CAP` in `api::affidavit_screening`.
const ADVISORY_LOCK_CLASS_LAWYER_SLOTS: i32 = 4_200;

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
pub async fn get_users_table(pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as!(UserInfo, "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url, lightning_contact, consultation_fee_sats, onchain_address FROM users")
        .fetch_all(pool.get_ref())
        .await;

    let users = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching users table");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(users))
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
pub async fn get_rooms(
    _req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as!(
        RoomInfo,
        "SELECT room_id, room_name, user_count, active FROM rooms"
    )
    .fetch_all(pool.get_ref())
    .await;

    let rooms = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching rooms");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(rooms))
}

/// Increments the user count for a specific room.
///
/// Returns an error if the room is already full (limit: 5 users) or not found.
pub async fn join_room(
    pool: web::Data<sqlx::PgPool>,
    room_id: web::Path<i32>,
) -> Result<HttpResponse, ApiError> {
    info!(room_id = *room_id, "[presence] join_room API hit");

    let room = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", *room_id)
        .fetch_optional(pool.get_ref())
        .await;

    match room {
        Ok(Some(_)) => Ok(HttpResponse::Ok().body(
            "Join request acknowledged. Live occupancy is tracked via websocket session presence.",
        )),
        Ok(None) => {
            warn!(
                room_id = *room_id,
                "[presence] join_room requested for unknown room"
            );
            Err(ApiError::NotFound("Room not found".into()))
        }
        Err(e) => {
            error!(room_id = *room_id, error = %e, "[presence] join_room failed while checking room");
            Err(ApiError::Db(e))
        }
    }
}

/// Decrements the user count for a specific room.
///
/// Clamps the count to a minimum of 0. Typically called when a user leaves a session.
pub async fn leave_room(
    pool: web::Data<sqlx::PgPool>,
    room_id: web::Path<i32>,
) -> Result<HttpResponse, ApiError> {
    info!(room_id = *room_id, "[presence] leave_room API hit");

    let room = sqlx::query!("SELECT room_id FROM rooms WHERE room_id = $1", *room_id)
        .fetch_optional(pool.get_ref())
        .await;

    match room {
        Ok(Some(_)) => Ok(HttpResponse::Ok().body(
            "Leave request acknowledged. Live occupancy is tracked via websocket session presence.",
        )),
        Ok(None) => {
            warn!(
                room_id = *room_id,
                "[presence] leave_room requested for unknown room"
            );
            Err(ApiError::NotFound("Room not found".into()))
        }
        Err(e) => {
            error!(room_id = *room_id, error = %e, "[presence] leave_room failed while checking room");
            Err(ApiError::Db(e))
        }
    }
}

pub async fn get_lawyers(pool: web::Data<sqlx::PgPool>) -> Result<HttpResponse, ApiError> {
    let result = sqlx::query_as!(
        LawyerWithSpecialization,
        r#"SELECT u.id, u.npub,
                  COALESCE(array_agg(pa.practice_area) FILTER (WHERE pa.practice_area IS NOT NULL), '{}') AS "specialization!"
           FROM users u
           LEFT JOIN lawyer_practice_areas pa ON pa.lawyer_id = u.id
           WHERE u.is_lawyer = true AND u.approval_status = 'approved'
           GROUP BY u.id, u.npub"#
    )
    .fetch_all(pool.get_ref())
    .await;

    let lawyers = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching lawyers");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(lawyers))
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
    _pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let _claims = check_auth_bearer(&req)?;

    Ok(HttpResponse::Ok().body("API test endpoint"))
}

// Reserves a time slot for a short-lived 'pending' hold for the authenticated end-user
// before payment, makes the partial unique index atomic
// a second end-user going for the same slot gets a 409 CONFLICT and never reaches payment.
pub async fn reserve_slot(
    req: HttpRequest,
    slot: web::Json<NewBookedSlot>,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    let client_id = f64::from(claims.user_id) as i64;

    if slot.start_time <= chrono::Utc::now() {
        return Err(ApiError::BadRequest(
            "Cannot reserve a time slot in the past".into(),
        ));
    }

    //Verify first if lawyer exist and is actually a lawyer
    let lawyer_exists = sqlx::query!(
        "SELECT id FROM public.users WHERE id = $1 AND is_lawyer = true",
        slot.lawyer_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to verify lawyer");
        ApiError::Db(e)
    })?;

    if lawyer_exists.is_none() {
        return Err(ApiError::NotFound(
            "Lawyer not found or user is not a lawyer".into(),
        ));
    }

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "failed to begin reserve tx");
        ApiError::Db(e)
    })?;

    // Release any stale (expired) pending hold on this exact slot so it can be re-claimed.
    sqlx::query!(
        "UPDATE public.lawyer_time_slots
         SET status = 'cancelled', updated_at = now()
         WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
           AND status = 'pending' AND reserved_until < now()",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to release stale holds");
        ApiError::Db(e)
    })?;

    // Claim the slot as a hold sized to the payment method's own expiry window: on-chain
    // BTCPay checkouts are valid for 24 hours, Lightning invoices for 30 minutes. ON
    // CONFLICT against the partial unique index makes this a no-op if someone already
    // holds/booked it.
    let hold_duration = if slot.payment_method.as_deref() == Some("onchain") {
        chrono::Duration::hours(24)
    } else {
        chrono::Duration::minutes(30)
    };
    let reserved_until = chrono::Utc::now() + hold_duration;

    let inserted = sqlx::query!(
        "INSERT INTO public.lawyer_time_slots
            (lawyer_id, client_id, start_time, end_time, status, reserved_until, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'pending', $5, now(), now())
         ON CONFLICT (lawyer_id, start_time, end_time) WHERE status IN ('booked', 'pending')
         DO NOTHING
         RETURNING id",
        slot.lawyer_id as i64, client_id, slot.start_time, slot.end_time, reserved_until
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| { error!(error = ?e, "failed to reserve slot"); ApiError::Db(e) })?;

    if let Some(row) = inserted {
        tx.commit().await.map_err(|e| {
            error!(error = ?e, "reserve commit failed");
            ApiError::Db(e)
        })?;
        return Ok(
            HttpResponse::Ok().json(serde_json::json!({ "status": "reserved", "id": row.id }))
        );
    }

    // No row inserted → an active claim already exists. If it's THIS client's own hold
    // (double-click / resume), treat as success (idempotent); otherwise it's taken.
    let existing = sqlx::query!(
        "SELECT id, client_id, status FROM public.lawyer_time_slots
         WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
           AND status IN ('booked', 'pending')
         LIMIT 1",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to read existing claim");
        ApiError::Db(e)
    })?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "reserve commit failed");
        ApiError::Db(e)
    })?;

    match existing {
        // Client's own live hold → resume the same reservation (idempotent).
        Some(r) if r.status == "pending" && r.client_id == Some(client_id) => {
            Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "reserved", "id": r.id })))
        }

        // Client's own confirmed booking → they already paid for this slot; don't let them pay again.
        Some(r) if r.status == "booked" && r.client_id == Some(client_id) => {
            Ok(HttpResponse::Ok()
                .json(serde_json::json!({ "status": "already_booked", "id": r.id })))
        }

        // Held/booked by someone else.
        _ => Err(ApiError::Conflict(
            "This slot is no longer available. Please choose another time.".into(),
        )),
    }
}

// Releases the authenticated end-user's own 'pending' hold on a slot (called when they
// abandon/cancel payment) so it frees immediately instead of waiting for expiry.
pub async fn release_slot(
    req: HttpRequest,
    slot: web::Json<NewBookedSlot>,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = check_auth_bearer(&req)?;
    let client_id = f64::from(claims.user_id) as i64;

    sqlx::query!(
        "UPDATE public.lawyer_time_slots
        SET status = 'cancelled', updated_at = now()
        WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
            AND client_id=$4 AND status='pending'",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time,
        client_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to release slot");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "released" })))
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
) -> Result<HttpResponse, ApiError> {
    info!(
        lawyer_id = *lawyer_id,
        "fetching unavailable slots for lawyer"
    );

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
            return Err(ApiError::NotFound(
                "Lawyer not found or user is not a lawyer".into(),
            ));
        }
        Err(e) => {
            error!(error = ?e, "failed to verify lawyer");
            return Err(ApiError::Db(e));
        }
    }

    // Convert i32 to i64 for the query
    let lawyer_id_i64 = *lawyer_id as i64;

    // Fetch unavailable slots from calendar_events (only 'unavailable' type, not 'note')
    let unavailable = sqlx::query!(
        "SELECT id, owner_user_id, start_time, end_time, reason, event_type, title, description FROM public.calendar_events WHERE owner_user_id = $1 AND status = 'active' AND event_type = 'unavailable'",
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching unavailable slots");
        ApiError::Db(e)
    })?;

    // Fetch booked slots (plus any still-live reservation holds) from lawyer_time_slots.
    // That table has no title/description columns (they belong to calendar_events only),
    // so the booking branch emits NULLs for them.
    let booked = sqlx::query_as!(
        LawyerTimeSlot,
        "SELECT id, lawyer_id, client_id, start_time, end_time, status, reason, attorney_confirmed, payment_tier, lightning_payment_hash, payment_proof_key, NULL::varchar AS event_type, NULL::text AS title, NULL::text AS description FROM public.lawyer_time_slots WHERE lawyer_id = $1 AND (status = 'booked' OR (status = 'pending' AND reserved_until > now())) ORDER BY start_time ASC",
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching booked slots");
        ApiError::Db(e)
    })?;

    // Merge results
    let mut slots: Vec<LawyerTimeSlot> = unavailable
        .into_iter()
        .map(|row| LawyerTimeSlot {
            id: row.id,
            lawyer_id: row.owner_user_id,
            client_id: None,
            start_time: row.start_time,
            end_time: row.end_time,
            status: "unavailable".to_string(),
            reason: row.reason,
            attorney_confirmed: false,
            event_type: Some(row.event_type),
            title: row.title,
            description: row.description,
            payment_tier: None,
            lightning_payment_hash: None,
            payment_proof_key: None,
        })
        .collect();
    slots.extend(booked);
    slots.sort_by(|a, b| a.start_time.cmp(&b.start_time));

    let npub = sqlx::query_as!(
        LawyerNpub,
        r#"SELECT npub from users where id = $1 LIMIT 1"#,
        *lawyer_id
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching lawyer npub");
        ApiError::Db(e)
    })?;

    let slots_with_npub = LawyerTimeSlotWithNpub { npub, slots };
    Ok(HttpResponse::Ok().json(slots_with_npub))
}

/// Fetches all unavailable and booked slots for the currently authenticated lawyer.
///
/// Intended for use in the lawyer's admin dashboard. Requires Bearer authentication.
pub async fn get_my_unavailable_slots(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let lawyer_id = claims.user_id;

    info!(
        lawyer_id,
        "fetching unavailable slots for authenticated lawyer"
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
            return Err(ApiError::NotFound("User is not a lawyer".into()));
        }
        Err(e) => {
            error!(error = ?e, "failed to verify lawyer");
            return Err(ApiError::Db(e));
        }
    }

    // Convert i32 to i64 for the query
    let lawyer_id_i64 = lawyer_id as i64;

    // Fetch unavailable slots from calendar_events (both 'unavailable' and 'note' types)
    let unavailable = sqlx::query!(
        "SELECT id, owner_user_id, start_time, end_time, reason, event_type, title, description FROM public.calendar_events WHERE owner_user_id = $1 AND status = 'active'",
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching my unavailable slots");
        ApiError::Db(e)
    })?;

    // Fetch booked slots from lawyer_time_slots (no title/description columns there — see above).
    let booked = sqlx::query_as!(
        LawyerTimeSlot,
        "SELECT id, lawyer_id, client_id, start_time, end_time, status, reason, attorney_confirmed, payment_tier, lightning_payment_hash, payment_proof_key, NULL::varchar AS event_type, NULL::text AS title, NULL::text AS description FROM public.lawyer_time_slots WHERE lawyer_id = $1 AND status = 'booked' ORDER BY start_time ASC",
        lawyer_id_i64
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching my booked slots");
        ApiError::Db(e)
    })?;

    // Merge results
    let mut slots: Vec<LawyerTimeSlot> = unavailable
        .into_iter()
        .map(|row| LawyerTimeSlot {
            id: row.id,
            lawyer_id: row.owner_user_id,
            client_id: None,
            start_time: row.start_time,
            end_time: row.end_time,
            status: "unavailable".to_string(),
            reason: row.reason,
            attorney_confirmed: false,
            event_type: Some(row.event_type),
            title: row.title,
            description: row.description,
            payment_tier: None,
            lightning_payment_hash: None,
            payment_proof_key: None,
        })
        .collect();
    slots.extend(booked);
    slots.sort_by(|a, b| a.start_time.cmp(&b.start_time));

    Ok(HttpResponse::Ok().json(slots))
}

/// Adds a new unavailability period for the authenticated lawyer.
///
/// Takes a JSON body with `start_time`, `end_time`, and `reason`. Requires Bearer authentication and lawyer role.
pub async fn add_unavailable_slot(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot: web::Json<NewUnavailableSlot>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let owner_user_id = i64::from(claims.user_id);

    // Validate and default event_type
    let event_type = slot.event_type.as_deref().unwrap_or("unavailable");
    if !matches!(event_type, "unavailable" | "note") {
        return Err(ApiError::BadRequest(
            "Invalid event_type. Must be 'unavailable' or 'note'.".into(),
        ));
    }

    // Insert the unavailable slot into calendar_events, returning its id so the frontend
    // can derive a stable Nostr `d` tag (NIP-33 replaceable event) for this slot.
    // created_by_user_id (migration 048, NOT NULL) is the lawyer themself here -- this row
    // is always self-created, never assigned by someone else.
    let result = sqlx::query!(
        "INSERT INTO public.calendar_events (owner_user_id, created_by_user_id, start_time, end_time, reason, event_type, title, description)
         VALUES ($1, $1, $2, $3, $4, $5, $6, $7)
         RETURNING id",
        owner_user_id,
        slot.start_time,
        slot.end_time,
        slot.reason,
        event_type,
        slot.title,
        slot.description
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to add unavailable slot");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "id": result.id })))
}

/// Books a time slot with a lawyer for the authenticated client.
///
/// Creates a new entry in `lawyer_time_slots` with status 'booked'. Requires Bearer authentication.
pub async fn add_booked_slot(
    req: HttpRequest,
    slot: web::Json<NewBookedSlot>,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let client_id = i64::from(claims.user_id);

    // Verify the lawyer exists and is actually a lawyer. `npub` is selected alongside the
    // existence check purely so the notification body below can name them: the CLIENT is
    // the caller here, so claims.sub is the client's npub, not the lawyer's. This probe
    // already runs unconditionally, so carrying npub out of it costs no extra round-trip.
    let lawyer_check = sqlx::query!(
        "SELECT id, npub FROM public.users WHERE id = $1 AND is_lawyer = true",
        slot.lawyer_id as i64
    )
    .fetch_optional(pool.get_ref())
    .await;

    let lawyer_npub = match lawyer_check {
        Ok(Some(row)) => row.npub,
        Ok(None) => {
            return Err(ApiError::NotFound(
                "Lawyer not found or user is not a lawyer".into(),
            ));
        }
        Err(e) => {
            error!(error = ?e, "failed to verify lawyer");
            return Err(ApiError::Db(e));
        }
    };

    // Authoritative confirmation: derive payment_tier/lightning_payment_hash from a paid,
    // owned invoice row — never from the request body. No invoice_id (the pro-bono path)
    // means no tier is trusted at all, so it always lands attorney_confirmed = false.
    let (payment_tier, lightning_payment_hash): (Option<String>, Option<String>) = match slot
        .invoice_id
    {
        Some(invoice_id) => {
            let invoice = sqlx::query!(
                "SELECT lawyer_id, client_id, paid, payment_tier, lawyer_payment_hash
                     FROM invoices WHERE id = $1",
                invoice_id
            )
            .fetch_optional(pool.get_ref())
            .await
            .map_err(|e| {
                error!(error = ?e, "failed to look up invoice");
                ApiError::Db(e)
            })?
            .ok_or_else(|| ApiError::NotFound("Invoice not found".into()))?;

            if invoice.lawyer_id != slot.lawyer_id {
                return Err(ApiError::Forbidden(
                    "Invoice does not belong to this lawyer".into(),
                ));
            }
            if invoice.client_id != Some(client_id) {
                return Err(ApiError::Forbidden(
                    "Invoice does not belong to this caller".into(),
                ));
            }
            // The lud16_manual_confirm screenshot-proof sub-path never sets invoices.paid —
            // there's no automated verification for it, only the lawyer's own review of the
            // uploaded screenshot. A payment_proof_key on the request is that proof, so it
            // stands in for the paid check instead of requiring it.
            if slot.payment_proof_key.is_none() && !invoice.paid.unwrap_or(false) {
                return Err(ApiError::BadRequest("Invoice has not been paid".into()));
            }

            // A proof key alongside any OTHER tier means the client didn't actually use
            // that tier's auto-verified path (e.g. lud21_direct) — they paid via the
            // external-zap page instead, which settles outside MIL - Online entirely.
            // lud16_manual_confirm's own screenshot-upload alternative is exempted: that
            // tier is already an accurate label for it. Relabel so invoices.payment_tier
            // reflects what actually happened, not just what the invoice could have done.
            let payment_tier = if slot.payment_proof_key.is_some()
                && invoice.payment_tier.as_deref() != Some("lud16_manual_confirm")
            {
                if let Err(e) = sqlx::query!(
                    "UPDATE invoices SET payment_tier = 'external_zap_only' WHERE id = $1",
                    invoice_id
                )
                .execute(pool.get_ref())
                .await
                {
                    error!(error = ?e, "failed to relabel invoice payment_tier to external_zap_only");
                }
                Some("external_zap_only".to_string())
            } else {
                invoice.payment_tier
            };

            (payment_tier, invoice.lawyer_payment_hash)
        }
        None => (None, None),
    };

    // Allowlist, not a blocklist: only tiers the server independently verified itself
    // land as attorney_confirmed = true. Everything else — including a missing tier —
    // defaults to requiring the lawyer's explicit review. A payment_proof_key always
    // forces manual review regardless of the invoice's tier: it means the client's wallet
    // couldn't be auto-verified through that tier's normal channel (e.g. paid via the
    // external-zap page instead of the tracked bolt11), so payment_tier here reflects what
    // the invoice COULD have auto-verified, not what actually happened for this booking.
    let auto_confirmed = slot.payment_proof_key.is_none()
        && matches!(
            payment_tier.as_deref(),
            Some("lud21_direct")
                | Some("nwc_verify")
                | Some("nip57_zap_verify")
                | Some("lawyer_btcpay_lightning_fallback")
                | Some("lawyer_onchain_fallback")
        );

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "failed to begin booking tx");
        ApiError::Db(e)
    })?;

    // Preferred path: promote this client's own pending hold to a confirmed booking.
    // (Matches even an expired-but-not-yet-swept hold — the slot is still theirs.)
    let promoted = sqlx::query!(
        "UPDATE public.lawyer_time_slots
         SET status = 'booked', reserved_until = NULL, updated_at = now(),
             attorney_confirmed = $5, payment_tier = $6, lightning_payment_hash = $7,
             payment_proof_key = $8, invoice_id = $9
         WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
           AND client_id = $4 AND status = 'pending'
         RETURNING id",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time,
        client_id,
        auto_confirmed,
        payment_tier,
        lightning_payment_hash,
        slot.payment_proof_key,
        slot.invoice_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to promote hold");
        if is_unique_violation(&e) {
            ApiError::Conflict("This invoice has already been used for a booking".into())
        } else {
            ApiError::Db(e)
        }
    })?;

    if let Some(row) = &promoted {
        if auto_confirmed {
            let body = serde_json::json!({ "lawyer_npub": lawyer_npub }).to_string();
            create_notification(
                &mut *tx,
                CreateNotificationParams {
                    recipient_user_id: client_id as i32,
                    notif_type: NotifType::PaymentVerified,
                    body: Some(&body),
                    reference_id: Some(row.id),
                },
            )
            .await
            .map_err(|e| {
                error!(error = ?e, "failed to write payment_verified notification");
                ApiError::Db(e)
            })?;
        }
        tx.commit().await.map_err(|e| {
            error!(error = ?e, "booking commit failed");
            ApiError::Db(e)
        })?;
        return Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })));
    }

    // Idempotent: this client already has it booked (e.g. a duplicate confirm) → success.
    let already = sqlx::query!(
        "SELECT id FROM public.lawyer_time_slots
         WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
           AND client_id = $4 AND status = 'booked' LIMIT 1",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time,
        client_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to check existing booking");
        ApiError::Db(e)
    })?;

    if already.is_some() {
        tx.commit().await.map_err(|e| {
            error!(error = ?e, "booking commit failed");
            ApiError::Db(e)
        })?;
        return Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })));
    }

    // Fallback (no hold — e.g. pro-bono path that skipped reserve, or hold swept away).
    sqlx::query!(
        "UPDATE public.lawyer_time_slots
         SET status = 'cancelled', updated_at = now()
         WHERE lawyer_id = $1 AND start_time = $2 AND end_time = $3
           AND status = 'pending' AND reserved_until < now()",
        slot.lawyer_id as i64,
        slot.start_time,
        slot.end_time
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to clear expired holds");
        ApiError::Db(e)
    })?;

    let inserted = sqlx::query!(
        "INSERT INTO public.lawyer_time_slots
            (lawyer_id, client_id, start_time, end_time, status, attorney_confirmed,
             payment_tier, lightning_payment_hash, payment_proof_key, invoice_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'booked', $5, $6, $7, $8, $9, now(), now())
         ON CONFLICT (lawyer_id, start_time, end_time) WHERE status IN ('booked', 'pending')
         DO NOTHING
         RETURNING id",
        slot.lawyer_id as i64, client_id, slot.start_time, slot.end_time,
        auto_confirmed, payment_tier, lightning_payment_hash, slot.payment_proof_key,
        slot.invoice_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to add booked slot");
        if is_unique_violation(&e) { ApiError::Conflict("This invoice has already been used for a booking".into()) }
        else { ApiError::Db(e) }
    })?;

    if let Some(row) = &inserted {
        if auto_confirmed {
            let body = serde_json::json!({ "lawyer_npub": lawyer_npub }).to_string();
            create_notification(
                &mut *tx,
                CreateNotificationParams {
                    recipient_user_id: client_id as i32,
                    notif_type: NotifType::PaymentVerified,
                    body: Some(&body),
                    reference_id: Some(row.id),
                },
            )
            .await
            .map_err(|e| {
                error!(error = ?e, "failed to write payment_verified notification");
                ApiError::Db(e)
            })?;
        }
    }

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "booking commit failed");
        ApiError::Db(e)
    })?;

    if inserted.is_some() {
        Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
    } else {
        Err(ApiError::Conflict(
            "This slot is no longer available.".into(),
        ))
    }
}

/// True if a Postgres error is a unique-constraint violation (SQLSTATE 23505) — used to
/// turn the `ux_lawyer_time_slots_invoice_id` replay guard into a clean 409 instead of a 500.
fn is_unique_violation(e: &sqlx::Error) -> bool {
    matches!(e, sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505"))
}

/// Fetches all bookings made by the authenticated client with a specific lawyer.
///
/// Returns a list of `LawyerTimeSlot` objects with status 'booked'. Requires Bearer authentication.
pub async fn get_user_bookings_from_a_lawyer(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    lawyer_id: web::Path<i32>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let client_id = claims.user_id;

    info!(
        lawyer_id = *lawyer_id,
        client_id, "fetching booked slots for lawyer and client"
    );

    let result = sqlx::query_as!(
        LawyerTimeSlot,
        r#"SELECT id, lawyer_id, client_id, start_time, end_time, status, reason, attorney_confirmed, payment_tier, lightning_payment_hash, payment_proof_key, NULL::varchar AS event_type, NULL::text AS title, NULL::text AS description
         FROM lawyer_time_slots
         WHERE lawyer_id = $1 AND client_id = $2 AND status = 'booked'
         ORDER BY start_time ASC"#,
        *lawyer_id as i64,
        client_id as i64
    )
    .fetch_all(pool.get_ref())
    .await;

    let slots = result.map_err(|e| {
        error!(error = ?e, "database query failed while fetching user bookings");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(slots))
}

/// Every booking belonging to the authenticated client, across all lawyers.
///
/// The existing client route (`get_my_bookings/{lawyer_id}`) is scoped to a single
/// lawyer, which suits the per-lawyer calendar but can't back a "my consultations"
/// list. `client_id` is bound from the caller's claims, never from the path, so a
/// client can only ever read their own bookings.
pub async fn get_my_client_bookings(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let client_id = f64::from(claims.user_id) as i64;

    info!(client_id, "fetching all bookings for client");

    let bookings = sqlx::query_as!(
        ClientBookingWithLawyerNpub,
        r#"SELECT s.id, s.lawyer_id, u.npub AS lawyer_npub, s.start_time, s.end_time,
                  s.status, s.reason, s.attorney_confirmed
           FROM public.lawyer_time_slots s
           LEFT JOIN public.users u ON u.id = s.lawyer_id
           WHERE s.client_id = $1 AND s.status = 'booked'
           ORDER BY s.start_time ASC"#,
        client_id
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(client_id, error = ?e, "failed fetching client bookings");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(bookings))
}

/// Updates an unavailable slot (reschedule and/or edit its title, description, event type).
///
/// Requires Bearer authentication and lawyer role. Every field on `UpdateSlotRequest` is optional:
/// a drag/resize sends times only, the event-detail modal's Edit may send text only, or both.
///
/// Times are validated against the row's *effective* values (request field if present, current
/// column otherwise), not just against each other — otherwise moving only `start_time` past an
/// untouched `end_time` would slip past the check and hit the table's
/// `calendar_events_valid_time_range` constraint as an opaque 500. The read and the write run in
/// one transaction with `FOR UPDATE` so a concurrent edit can't invalidate the range between them.
///
/// "Not yours" and "doesn't exist" both collapse to 404 — the ownership predicate is deliberately
/// part of the lookup so this endpoint can't be used to probe for other lawyers' slot IDs.
pub async fn update_unavailable_slot(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
    body: web::Json<UpdateSlotRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let owner_user_id = i64::from(claims.user_id);

    // Reject a body that would issue a no-op UPDATE rather than silently reporting success.
    if body.start_time.is_none()
        && body.end_time.is_none()
        && body.title.is_none()
        && body.description.is_none()
        && body.event_type.is_none()
    {
        return Err(ApiError::BadRequest(
            "No fields to update. Provide at least one of start_time, end_time, title, description, event_type.".into(),
        ));
    }

    // Validate event_type up front, matching add_unavailable_slot's contract.
    if let Some(event_type) = body.event_type.as_deref() {
        if !matches!(event_type, "unavailable" | "note") {
            return Err(ApiError::BadRequest(
                "Invalid event_type. Must be 'unavailable' or 'note'.".into(),
            ));
        }
    }

    let mut tx = pool.begin().await.map_err(|e| {
        error!(error = ?e, "failed to begin transaction for slot update");
        ApiError::Db(e)
    })?;

    let current = sqlx::query!(
        "SELECT start_time, end_time FROM public.calendar_events
         WHERE id = $1 AND owner_user_id = $2 AND status = 'active'
         FOR UPDATE",
        *slot_id,
        owner_user_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to load unavailable slot for update");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("Unavailable slot not found".into()))?;

    let effective_start = body.start_time.unwrap_or(current.start_time);
    let effective_end = body.end_time.unwrap_or(current.end_time);
    if effective_end <= effective_start {
        return Err(ApiError::BadRequest(
            "end_time must be after start_time".into(),
        ));
    }

    // COALESCE leaves any column whose request field was omitted untouched.
    sqlx::query!(
        "UPDATE public.calendar_events
         SET start_time = $1,
             end_time = $2,
             title = COALESCE($3, title),
             description = COALESCE($4, description),
             event_type = COALESCE($5, event_type),
             updated_at = now()
         WHERE id = $6 AND owner_user_id = $7 AND status = 'active'",
        effective_start,
        effective_end,
        body.title,
        body.description,
        body.event_type,
        *slot_id,
        owner_user_id
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to update unavailable slot");
        ApiError::Db(e)
    })?;

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "failed to commit unavailable slot update");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// Cancels (soft-deletes) an unavailable slot.
///
/// Sets the slot's status to 'cancelled' instead of hard-deleting it, preserving audit history.
/// Requires Bearer authentication and lawyer role.
pub async fn cancel_unavailable_slot(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let owner_user_id = i64::from(claims.user_id);

    let result = sqlx::query!(
        "UPDATE public.calendar_events
         SET status = 'cancelled', updated_at = now()
         WHERE id = $1 AND owner_user_id = $2 AND status = 'active'
         RETURNING id",
        *slot_id,
        owner_user_id
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to cancel unavailable slot");
        ApiError::Db(e)
    })?;

    match result {
        Some(_) => Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" }))),
        None => Err(ApiError::NotFound("Unavailable slot not found".into())),
    }
}

/// Fetches all bookings (booked slots) for the authenticated lawyer.
///
/// Returns a list of `LawyerTimeSlot` objects with status 'booked', ordered by start_time.
/// Requires Bearer authentication.
pub async fn get_my_bookings(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let lawyer_id = i64::from(claims.user_id);

    // Union of both sides of the 2026-08-07 rebase: the client-npub LEFT JOIN (needed by
    // the Clients tab and AdminMain's client-name resolution) plus the payment columns
    // (rendered by BookingRequests' payment-proof panel). Dropping either breaks a live
    // feature, since both consume this same list endpoint.
    let result = sqlx::query_as!(
        LawyerTimeSlotWithClientNpub,
        r#"SELECT s.id, s.lawyer_id, s.client_id, u.npub AS "client_npub?", s.start_time, s.end_time, s.status, s.reason, s.attorney_confirmed, s.payment_tier, s.lightning_payment_hash, s.payment_proof_key
         FROM public.lawyer_time_slots s
         LEFT JOIN public.users u ON u.id = s.client_id
         WHERE s.lawyer_id = $1 AND s.status = 'booked'
         ORDER BY s.start_time ASC"#,
        lawyer_id
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(lawyer_id = %lawyer_id, error = %e, "get_my_bookings failed");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(result))
}

/// Fetches a single booking owned by the authenticated lawyer, for the "view submission" detail page.
pub async fn get_booking_by_id(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let lawyer_id = i64::from(claims.user_id);
    let id = slot_id.into_inner();

    let slot = sqlx::query_as!(
        LawyerTimeSlot,
        r#"SELECT id, lawyer_id, client_id, start_time, end_time, status, reason, attorney_confirmed, payment_tier, lightning_payment_hash, payment_proof_key, NULL::varchar AS event_type, NULL::text AS title, NULL::text AS description
         FROM public.lawyer_time_slots
         WHERE id = $1 AND lawyer_id = $2"#,
        id,
        lawyer_id
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(lawyer_id = %lawyer_id, slot_id = %id, error = %e, "get_booking_by_id failed");
        ApiError::Db(e)
    })?;

    match slot {
        Some(s) => Ok(HttpResponse::Ok().json(s)),
        None => Err(ApiError::NotFound("Booking not found".into())),
    }
}

/// Marks a booking as confirmed by the attorney.
pub async fn confirm_booking(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let lawyer_id = i64::from(claims.user_id);
    let id = slot_id.into_inner();

    let mut tx = pool.get_ref().begin().await.map_err(|e| {
        error!(error = ?e, "failed to begin confirm_booking tx");
        ApiError::Db(e)
    })?;

    let updated = sqlx::query!(
        "UPDATE public.lawyer_time_slots SET attorney_confirmed = true, updated_at = now()
         WHERE id = $1 AND lawyer_id = $2 AND status = 'booked'
         RETURNING client_id",
        id,
        lawyer_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(lawyer_id = %lawyer_id, slot_id = %id, error = %e, "confirm_booking failed");
        ApiError::Db(e)
    })?;

    let row = match updated {
        Some(row) => row,
        None => {
            tx.rollback().await.ok();
            warn!(lawyer_id = %lawyer_id, slot_id = %id, "confirm_booking: booking not found");
            return Err(ApiError::NotFound(
                "Booking not found or already declined".into(),
            ));
        }
    };

    if let Some(client_id) = row.client_id {
        // ManualVerified, not PaymentVerified: this is a lawyer reviewing payment proof by
        // hand, distinct from add_booked_slot's server-auto-verified tiers. claims.sub is
        // the confirming lawyer's own npub -- the route is gated by
        // require_approved_lawyer_role, so the caller is definitionally the lawyer.
        let body = serde_json::json!({ "lawyer_npub": claims.sub }).to_string();
        create_notification(
            &mut *tx,
            CreateNotificationParams {
                recipient_user_id: client_id as i32,
                notif_type: NotifType::ManualVerified,
                body: Some(&body),
                reference_id: Some(id),
            },
        )
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to write manual_verified notification");
            ApiError::Db(e)
        })?;
    }

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "confirm_booking commit failed");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({"message": "Booking confirmed"})))
}

/// Moves an existing booking to a new time. Client-initiated; the lawyer must re-confirm.
///
/// In place rather than cancel-and-rebook, deliberately: `ux_lawyer_time_slots_invoice_id`
/// is unique, so a replacement row cannot carry `invoice_id` across without first nulling
/// it on the old one. Updating the same row preserves `invoice_id`, `payment_tier`,
/// `lightning_payment_hash` and `payment_proof_key` untouched — those are settled facts
/// about a payment that already happened, and moving the appointment does not change them.
///
/// `attorney_confirmed` is reset, and that is the point of the feature. Confirmation is
/// otherwise derived from the *payment tier* at booking time (see `add_booked_slot`), never
/// from the time itself, so a moved booking would keep asserting the lawyer had agreed to a
/// slot they never saw. Resetting it returns the booking to their Requests rail, which is
/// also the only notification available — no booking event notifies anyone server-side.
pub async fn reschedule_booking(
    claims: Claims,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
    body: web::Json<RescheduleBookingRequest>,
) -> Result<HttpResponse, ApiError> {
    let client_id = i64::from(claims.user_id);
    let id = slot_id.into_inner();
    let (start, end) = (body.start_time, body.end_time);

    if end <= start {
        return Err(ApiError::BadRequest(
            "end_time must be after start_time".into(),
        ));
    }
    if start <= chrono::Utc::now() {
        return Err(ApiError::BadRequest(
            "Cannot reschedule to a time in the past".into(),
        ));
    }

    let mut tx = pool.get_ref().begin().await.map_err(ApiError::Db)?;

    // Locked so a concurrent reschedule of the same booking cannot both pass the overlap
    // check below and then both write.
    let slot = sqlx::query!(
        "SELECT lawyer_id, start_time, end_time FROM public.lawyer_time_slots
         WHERE id = $1 AND client_id = $2 AND status = 'booked'
         FOR UPDATE",
        id,
        client_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    // One message for "not yours" and "not found" alike — distinguishing them would confirm
    // the existence of other clients' booking ids to anyone who can guess a number.
    let Some(slot) = slot else {
        tx.rollback().await.ok();
        return Err(ApiError::NotFound("Booking not found".into()));
    };

    // Nothing ever moves a finished consultation out of 'booked' — the hold sweeper only
    // touches 'pending' and decline is the lawyer's action — so a booking from months ago
    // is still selectable here. Without this a client could move a completed consultation
    // to next week, resetting attorney_confirmed and re-listing it as a live request.
    if slot.end_time <= chrono::Utc::now() {
        tx.rollback().await.ok();
        return Err(ApiError::ConflictWithCode(
            "That consultation has already taken place and cannot be moved.".into(),
            "BOOKING_ALREADY_ELAPSED",
        ));
    }

    // Pro-bono quota is accounted per calendar month in `pro_bono_monthly_usage`, which has
    // no foreign key to the booking and is never updated after insert. Moving a pro-bono
    // booking across a month boundary would therefore either burn the client's allowance for
    // a month they are no longer booked in, or free them to redeem a second code. Refusing
    // is the only option that does not write to quota accounting from a second place.
    //
    // Stays below the ownership check on purpose: this query is keyed by booking_id alone, so
    // hoisting it above would tell anyone guessing ids which bookings are pro-bono.
    let probono = sqlx::query!(
        "SELECT booking_month, booking_year FROM public.pro_bono_monthly_usage
         WHERE booking_id = $1",
        id as i32
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    if let Some(usage) = probono {
        use chrono::Datelike;
        let same_month =
            start.month() as i32 == usage.booking_month && start.year() == usage.booking_year;
        if !same_month {
            tx.rollback().await.ok();
            return Err(ApiError::ConflictWithCode(
                "A pro bono consultation can only be moved within the same month. \
                 Cancel and book again to use a different month."
                    .into(),
                "PROBONO_CROSS_MONTH",
            ));
        }
    }

    // Serialize reschedules per lawyer for the rest of this transaction. The `FOR UPDATE`
    // above locks only the row being moved, so without this two moves of *different* bookings
    // for the same lawyer both pass the overlap check below before either writes. Identical
    // target times are still caught by `ux_lawyer_slot_active`, but a partial overlap
    // (10:00-11:00 against 10:15-11:15) is not — that is the exact non-grid case the check
    // below exists for, so it has to hold under concurrency too.
    //
    // The column is `bigint` while `users.id` it references is `integer`, so this converts
    // rather than casts — a truncating cast would silently share one lock between two lawyers.
    let lock_key = i32::try_from(slot.lawyer_id)
        .map_err(|_| ApiError::Internal("Lawyer id out of range.".into()))?;
    sqlx::query!(
        "SELECT pg_advisory_xact_lock($1, $2)",
        ADVISORY_LOCK_CLASS_LAWYER_SLOTS,
        lock_key
    )
    .execute(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    // `ux_lawyer_slot_active` is a UNIQUE index on the exact (lawyer_id, start_time,
    // end_time) tuple, not an exclusion constraint — it would happily accept a move to
    // 10:15 while 10:00-11:00 is booked. The frontend's fixed slot grid is what keeps that
    // from happening today, and a server endpoint cannot assume it, so overlap is checked
    // explicitly here against both booked/held slots and the lawyer's unavailable events.
    let conflict = sqlx::query_scalar!(
        r#"SELECT EXISTS(
             SELECT 1 FROM public.lawyer_time_slots
             WHERE lawyer_id = $1 AND id <> $2
               AND (status = 'booked' OR (status = 'pending' AND reserved_until > now()))
               AND start_time < $4 AND end_time > $3
             UNION ALL
             SELECT 1 FROM public.calendar_events
             WHERE owner_user_id = $1 AND status = 'active' AND event_type = 'unavailable'
               AND start_time < $4 AND end_time > $3
           ) AS "conflict!""#,
        slot.lawyer_id,
        id,
        start,
        end
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::Db)?;

    if conflict {
        tx.rollback().await.ok();
        return Err(ApiError::ConflictWithCode(
            "That time is no longer available. Please choose another.".into(),
            "SLOT_UNAVAILABLE",
        ));
    }

    let updated = sqlx::query!(
        "UPDATE public.lawyer_time_slots
         SET start_time = $3, end_time = $4, attorney_confirmed = false, updated_at = now()
         WHERE id = $1 AND client_id = $2 AND status = 'booked'
         RETURNING id, lawyer_id, start_time, end_time, attorney_confirmed",
        id,
        client_id,
        start,
        end
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        // 23505 here is the exact-tuple `ux_lawyer_slot_active` collision, not the invoice
        // replay that `is_unique_violation` names — so it gets its own message.
        if is_unique_violation(&e) {
            ApiError::ConflictWithCode(
                "That time is no longer available. Please choose another.".into(),
                "SLOT_UNAVAILABLE",
            )
        } else {
            error!(client_id, slot_id = id, error = %e, "reschedule_booking update failed");
            ApiError::Db(e)
        }
    })?;

    let Some(updated) = updated else {
        tx.rollback().await.ok();
        return Err(ApiError::NotFound("Booking not found".into()));
    };

    tx.commit().await.map_err(ApiError::Db)?;

    info!(
        client_id,
        slot_id = id,
        from = %slot.start_time,
        to = %start,
        "booking rescheduled; awaiting lawyer re-confirmation"
    );

    Ok(HttpResponse::Ok().json(serde_json::json!({
        "id": updated.id,
        "lawyer_id": updated.lawyer_id,
        "start_time": updated.start_time,
        "end_time": updated.end_time,
        "attorney_confirmed": updated.attorney_confirmed,
    })))
}

/// Declines a booking by the attorney (marks as cancelled).
pub async fn decline_booking(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    slot_id: web::Path<i64>,
    // Option<Json<T>>, not Json<T>: BookingActionButtons.tsx and booking.json's two decline
    // tests all POST with no body, and a required body would 400 every one of them. Actix
    // yields None on a missing (or unparseable) payload rather than erroring.
    payload: Option<web::Json<DeclineBookingRequest>>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let lawyer_id = i64::from(claims.user_id);
    let id = slot_id.into_inner();

    /// Cap on the decline reason. It's rendered verbatim in the client's notification
    /// popover, so this is about keeping that readable, not a security boundary.
    const MAX_REASON_LEN: usize = 500;

    let reason: Option<String> = payload
        .and_then(|p| p.into_inner().reason)
        .map(|r| r.trim().chars().take(MAX_REASON_LEN).collect::<String>())
        .filter(|r| !r.is_empty());

    // Now transactional (it wasn't before): the client's notification must land atomically
    // with the cancellation, same contract as confirm_booking. RETURNING client_id is also
    // new -- the old bare UPDATE left the recipient out of scope entirely.
    let mut tx = pool.get_ref().begin().await.map_err(|e| {
        error!(error = ?e, "failed to begin decline_booking tx");
        ApiError::Db(e)
    })?;

    let updated = sqlx::query!(
        "UPDATE public.lawyer_time_slots SET status = 'cancelled', updated_at = now()
         WHERE id = $1 AND lawyer_id = $2 AND status = 'booked'
         RETURNING client_id",
        id,
        lawyer_id
    )
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| {
        error!(lawyer_id = %lawyer_id, slot_id = %id, error = %e, "decline_booking failed");
        ApiError::Db(e)
    })?;

    let row = match updated {
        Some(row) => row,
        None => {
            tx.rollback().await.ok();
            warn!(lawyer_id = %lawyer_id, slot_id = %id, "decline_booking: booking not found");
            return Err(ApiError::NotFound(
                "Booking not found or already declined".into(),
            ));
        }
    };

    if let Some(client_id) = row.client_id {
        // The reason lives only here, deliberately not in lawyer_time_slots.reason: that
        // column is already SELECTed by the booking-list endpoints, so writing it would
        // change what those return as a side effect of adding a notification.
        let body = serde_json::json!({
            "lawyer_npub": claims.sub,
            "reason": reason,
        })
        .to_string();
        create_notification(
            &mut *tx,
            CreateNotificationParams {
                recipient_user_id: client_id as i32,
                notif_type: NotifType::ManualRejected,
                body: Some(&body),
                reference_id: Some(id),
            },
        )
        .await
        .map_err(|e| {
            error!(error = ?e, "failed to write manual_rejected notification");
            ApiError::Db(e)
        })?;
    }

    tx.commit().await.map_err(|e| {
        error!(error = ?e, "decline_booking commit failed");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({"message": "Booking declined"})))
}

/// Stores pro bono documentation for lawyer approval.
///
/// Inserts a new row in the `approval` table with a 'pending' status. Requires Bearer
/// authentication. `lawyer_id` legitimately names a *different* user than the caller: this is
/// filed by a client applying to a specific lawyer's pro-bono program (see the `lawyerId`
/// route param in `Client/Calendar/calendar.tsx`, the calendar page being viewed), so it
/// can't simply be swapped for the caller's own `claims.user_id`. What must be validated
/// instead is that `lawyer_id` actually names an approved lawyer — otherwise any
/// authenticated caller (any role) could write an `approval` row against an arbitrary or
/// nonexistent user id.
pub async fn store_probono_docs(
    _req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    docs: web::Json<ProBonoDocs>,
) -> Result<HttpResponse, ApiError> {
    debug!(lawyer_id = docs.lawyer_id, document1 = ?docs.document1, document2 = ?docs.document2, "storing pro bono docs");

    let is_valid_lawyer = sqlx::query_scalar!(
        r#"SELECT EXISTS(
            SELECT 1 FROM users WHERE id::bigint = $1 AND is_lawyer = true AND approval_status = 'approved'
        ) as "exists!""#,
        docs.lawyer_id
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, lawyer_id = docs.lawyer_id, "DB error validating pro bono target lawyer");
        ApiError::Db(e)
    })?;

    if !is_valid_lawyer {
        return Err(ApiError::BadRequest(
            "lawyer_id must refer to an approved lawyer".into(),
        ));
    }

    sqlx::query!(
        "INSERT INTO approval (lawyer_id, document1, document2, status) VALUES ($1, $2, $3, $4)",
        docs.lawyer_id as i64,
        docs.document1,
        docs.document2,
        "pending"
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to store documents");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "message": "Documents stored successfully" })))
}

/// GET /db_api/lawyers/resources — public endpoint returning approved lawyers for resource-timeline view.
/// Returns id + npub only (no sensitive data, minimal PII).
pub async fn get_approved_lawyers_resources(
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    // `deactivated_at IS NULL`: this is the public-facing resource list, so a deactivated
    // lawyer must not appear as if they were still available.
    let lawyers = sqlx::query_as!(
        LawyerInfo,
        "SELECT id, npub FROM users
         WHERE is_lawyer = true AND approval_status = 'approved' AND deactivated_at IS NULL"
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching approved lawyers resources");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(lawyers))
}

/// GET /db_api/admin/all_unavailable_slots — SuperAdmin-only endpoint returning all lawyers' unavailable slots.
/// Used for the resource-timeline overview view.
pub async fn get_all_unavailable_slots(
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    // Fetch unavailable slots from calendar_events (only 'unavailable' type, not 'note')
    let calendar_rows = sqlx::query!(
        "SELECT id, owner_user_id, start_time, end_time, reason, event_type, title, description FROM public.calendar_events WHERE status = 'active' AND event_type = 'unavailable'"
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching all unavailable slots");
        ApiError::Db(e)
    })?;

    // Fetch booked slots from lawyer_time_slots (no title/description columns there — see
    // get_lawyer_unavailable_slots).
    let booked_slots = sqlx::query_as!(
        LawyerTimeSlot,
        "SELECT id, lawyer_id, client_id, start_time, end_time, status, reason, attorney_confirmed, payment_tier, lightning_payment_hash, payment_proof_key, NULL::varchar as event_type, NULL::text AS title, NULL::text AS description FROM public.lawyer_time_slots WHERE status = 'booked' ORDER BY start_time ASC"
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching all booked slots");
        ApiError::Db(e)
    })?;

    // Merge and sort results
    let mut all_slots: Vec<LawyerTimeSlot> = calendar_rows
        .into_iter()
        .map(|row| LawyerTimeSlot {
            id: row.id,
            lawyer_id: row.owner_user_id,
            client_id: None,
            start_time: row.start_time,
            end_time: row.end_time,
            status: "unavailable".to_string(),
            reason: row.reason,
            attorney_confirmed: false,
            event_type: Some(row.event_type),
            title: row.title,
            description: row.description,
            payment_tier: None,
            lightning_payment_hash: None,
            payment_proof_key: None,
        })
        .collect();
    all_slots.extend(booked_slots);
    all_slots.sort_by(|a, b| a.start_time.cmp(&b.start_time));

    Ok(HttpResponse::Ok().json(all_slots))
}

/// GET /db_api/admin/schedule/paralegal_resources — active paralegals for the Host's
/// resource-timeline "Paralegals" view. Mirrors `get_approved_lawyers_resources`'s shape
/// exactly so the frontend can reuse the same `{id, npub}[]` resource-row mapping.
pub async fn get_paralegal_resources(
    pool: web::Data<sqlx::PgPool>,
) -> Result<HttpResponse, ApiError> {
    let paralegals = sqlx::query_as!(
        LawyerInfo,
        "SELECT id, npub FROM public.users
         WHERE is_paralegal = true AND approval_status = 'approved' AND deactivated_at IS NULL"
    )
    .fetch_all(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching paralegal resources");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(paralegals))
}

/// POST /db_api/admin/schedule/events — a Host or Paralegal creates their own personal event
/// (not a task assignment -- see `assign_task`). Always `event_type = 'note'`, `owner_user_id
/// = created_by_user_id = claims.user_id` -- there is no assignee, this is the caller's own row.
pub async fn create_admin_calendar_event(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<NewAdminEventRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    if body.end_time <= body.start_time {
        return Err(ApiError::BadRequest(
            "end_time must be after start_time".into(),
        ));
    }

    let owner_id = i64::from(claims.user_id);
    let result = sqlx::query!(
        "INSERT INTO public.calendar_events
            (owner_user_id, created_by_user_id, start_time, end_time, event_type, title, description)
         VALUES ($1, $1, $2, $3, 'note', $4, $5)
         RETURNING id",
        owner_id,
        body.start_time,
        body.end_time,
        body.title,
        body.description
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to create admin calendar event");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "id": result.id })))
}

/// GET /db_api/admin/schedule/events?scope=own|all — the Admin Calendar's read endpoint,
/// role-branched:
///   - paralegal: always their own rows (self-created personal events + tasks assigned to
///     them), regardless of the `scope` query param -- a paralegal has no legitimate reason
///     to see another paralegal's calendar through this route.
///   - super_admin: `scope=all` (default) returns every paralegal's rows, for the Host's
///     "Paralegals" resource-timeline toggle; `scope=own` returns the Host's own personal
///     events, for when the Host views their own Day/Week/Month calendar.
pub async fn get_admin_calendar_events(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    query: web::Query<AdminCalendarEventsQuery>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    let caller_id = i64::from(claims.user_id);
    let scope_all = query.scope.as_deref() == Some("all");

    let events = if claims.role == "paralegal" || !scope_all {
        sqlx::query_as!(
            AdminCalendarEvent,
            r#"SELECT id, owner_user_id, assignee_user_id, created_by_user_id, start_time,
                      end_time, status, event_type, task_status, title, description, reason
               FROM public.calendar_events
               WHERE owner_user_id = $1 AND status = 'active'
               ORDER BY start_time ASC"#,
            caller_id
        )
        .fetch_all(pool.get_ref())
        .await
    } else {
        sqlx::query_as!(
            AdminCalendarEvent,
            r#"SELECT id, owner_user_id, assignee_user_id, created_by_user_id, start_time,
                      end_time, status, event_type, task_status, title, description, reason
               FROM public.calendar_events
               WHERE status = 'active'
                 AND owner_user_id IN (SELECT id FROM public.users WHERE is_paralegal = true)
               ORDER BY start_time ASC"#
        )
        .fetch_all(pool.get_ref())
        .await
    }
    .map_err(|e| {
        error!(error = ?e, "database query failed while fetching admin calendar events");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(events))
}

/// POST /db_api/admin/schedule/tasks — a Host assigns a task to a paralegal.
///
/// `owner_user_id` is set to the assignee (not the Host) so the row lands on the paralegal's
/// own calendar via the same `WHERE owner_user_id = claims.user_id` shape every other
/// own-calendar query already uses.
pub async fn assign_task(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    body: web::Json<NewTaskAssignmentRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;
    if claims.role != "super_admin" {
        return Err(ApiError::Forbidden("Only the Host can assign tasks".into()));
    }

    if body.end_time <= body.start_time {
        return Err(ApiError::BadRequest(
            "end_time must be after start_time".into(),
        ));
    }

    validate_assignee_is_paralegal(pool.get_ref(), body.assignee_user_id).await?;

    let assignee_id = i64::from(body.assignee_user_id);
    let host_id = i64::from(claims.user_id);
    let result = sqlx::query!(
        "INSERT INTO public.calendar_events
            (owner_user_id, assignee_user_id, created_by_user_id, start_time, end_time,
             event_type, task_status, title, description)
         VALUES ($1, $1, $2, $3, $4, 'task', 'pending', $5, $6)
         RETURNING id",
        assignee_id,
        host_id,
        body.start_time,
        body.end_time,
        body.title,
        body.description
    )
    .fetch_one(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to assign task");
        ApiError::Db(e)
    })?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "other",
            event_type: "calendar_task.assigned",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: None,
            actor_role: Some(claims.role.as_str()),
            message: "Host assigned a task to a paralegal",
            details: Some(serde_json::json!({
                "task_id": result.id,
                "assignee_user_id": body.assignee_user_id,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "id": result.id })))
}

/// PATCH /db_api/admin/schedule/events/{id} — edits title/time/description on an Admin
/// Calendar row. Deliberately excludes `task_status` (see `update_task_status`) so the
/// who-can-do-what boundary stays explicit at the route level rather than buried in
/// conditional field logic. Authorization: a paralegal may edit only their own non-task
/// rows; a Host may edit only a task they created (see `authorize_calendar_event_edit`).
pub async fn update_admin_calendar_event(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    event_id: web::Path<i64>,
    body: web::Json<UpdateSlotRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    if body.start_time.is_none()
        && body.end_time.is_none()
        && body.title.is_none()
        && body.description.is_none()
    {
        return Err(ApiError::BadRequest(
            "No fields to update. Provide at least one of start_time, end_time, title, description.".into(),
        ));
    }

    let existing = authorize_calendar_event_edit(pool.get_ref(), &claims, *event_id).await?;

    let effective_start = body.start_time.unwrap_or(existing.start_time);
    let effective_end = body.end_time.unwrap_or(existing.end_time);
    if effective_end <= effective_start {
        return Err(ApiError::BadRequest(
            "end_time must be after start_time".into(),
        ));
    }

    sqlx::query!(
        "UPDATE public.calendar_events
         SET start_time = $1,
             end_time = $2,
             title = COALESCE($3, title),
             description = COALESCE($4, description),
             updated_at = now()
         WHERE id = $5",
        effective_start,
        effective_end,
        body.title,
        body.description,
        *event_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to update admin calendar event");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// DELETE /db_api/admin/schedule/events/{id} — soft-deletes (cancels) an Admin Calendar row.
/// Same authorization rule and soft-delete-not-hard-delete pattern as `update_admin_calendar_event`
/// / `cancel_unavailable_slot`, preserving history for audit.
pub async fn delete_admin_calendar_event(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    event_id: web::Path<i64>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    let existing = authorize_calendar_event_edit(pool.get_ref(), &claims, *event_id).await?;

    sqlx::query!(
        "UPDATE public.calendar_events SET status = 'cancelled', updated_at = now() WHERE id = $1",
        *event_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to cancel admin calendar event");
        ApiError::Db(e)
    })?;

    log_event(
        pool.get_ref(),
        LogEventParams {
            category: "other",
            event_type: "calendar_task.deleted",
            severity: "info",
            actor_user_id: Some(claims.user_id),
            actor_npub: None,
            actor_role: Some(claims.role.as_str()),
            message: "Admin calendar event cancelled",
            details: Some(serde_json::json!({
                "event_id": *event_id,
                "event_type": existing.event_type,
            })),
        },
    )
    .await;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}

/// PATCH /db_api/admin/schedule/events/{id}/status — moves a task through
/// pending/in_progress/done. Allowed for the assignee (moving their own task) or the Host
/// who created it (override/close). Not applicable to non-task rows.
pub async fn update_task_status(
    req: HttpRequest,
    pool: web::Data<sqlx::PgPool>,
    event_id: web::Path<i64>,
    body: web::Json<TaskStatusUpdateRequest>,
) -> Result<HttpResponse, ApiError> {
    let claims = claims_from_req(&req).map_err(|e| ApiError::Unauthorized(e.to_string()))?;

    if !matches!(
        body.task_status.as_str(),
        "pending" | "in_progress" | "done"
    ) {
        return Err(ApiError::BadRequest(
            "Invalid task_status. Must be 'pending', 'in_progress', or 'done'.".into(),
        ));
    }

    let row = sqlx::query_as!(
        CalendarEventOwnership,
        r#"SELECT owner_user_id, assignee_user_id, created_by_user_id, event_type,
                  start_time, end_time
           FROM public.calendar_events
           WHERE id = $1 AND status = 'active'"#,
        *event_id
    )
    .fetch_optional(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to load task for status update");
        ApiError::Db(e)
    })?
    .ok_or_else(|| ApiError::NotFound("Calendar event not found".into()))?;

    if row.event_type != "task" {
        return Err(ApiError::BadRequest(
            "task_status only applies to task events".into(),
        ));
    }

    let caller_id = i64::from(claims.user_id);
    let is_assignee = row.assignee_user_id == Some(caller_id);
    let is_creator_host = claims.role == "super_admin" && row.created_by_user_id == caller_id;
    if !is_assignee && !is_creator_host {
        return Err(ApiError::NotFound("Calendar event not found".into()));
    }

    sqlx::query!(
        "UPDATE public.calendar_events SET task_status = $1, updated_at = now() WHERE id = $2",
        body.task_status,
        *event_id
    )
    .execute(pool.get_ref())
    .await
    .map_err(|e| {
        error!(error = ?e, "failed to update task status");
        ApiError::Db(e)
    })?;

    Ok(HttpResponse::Ok().json(serde_json::json!({ "status": "ok" })))
}
