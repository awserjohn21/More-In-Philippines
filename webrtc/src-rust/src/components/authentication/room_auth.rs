//! Authorization for video-room access: `GET /api/rooms/{room_id}/access` (consumed by
//! `yjs-server.cjs`, which terminates the document socket but has no Postgres of its own)
//! and the `/ws/{room_id}` presence upgrade.
//!
//! Mirrors `chat_auth`: one policy fn, several enforcement points, because a socket that
//! upgrades at the App root cannot be wrapped by scope middleware. Gating only the REST
//! surface would be theater — the Yjs document socket is where the privileged content
//! actually flows.
//!
//! `rooms.room_id` IS the owning lawyer's `users.id` — see `rooms_room_id_fkey` in
//! `dump.sql` and `create_room_for_user`. That equality is the entire host rule and needs
//! no lookup, which also means room ids are sequential integers and therefore trivially
//! enumerable: this policy is the only thing standing between a guessed integer and a
//! lawyer's session documents.

use sqlx::PgPool;
use tracing::error;

use crate::components::errors::ApiError;
use crate::components::structs::auth::Claims;

/// How early a booked client may enter, in minutes before `start_time`.
pub const JOIN_GRACE_BEFORE_START_MINUTES: i32 = 15;
/// How long a booked client may stay (and reconnect), in minutes after `end_time`.
///
/// Deliberately generous. The presence socket reconnects on every mobile network flip, so
/// a tight window would drop a client out of a call that merely ran long. An admission
/// row (below) is the escape hatch when even this is not enough.
pub const JOIN_GRACE_AFTER_END_MINUTES: i32 = 60;

/// How long a host's manual admission stays valid, in hours.
///
/// Long enough to cover any single sitting plus reconnects; short enough that it is not a
/// standing grant. Re-admitting refreshes it.
pub const ADMISSION_TTL_HOURS: i32 = 12;

/// Outcome of the room policy.
///
/// `Denied` is a *decision*, not an error — a DB failure must surface as `Err` and never
/// collapse into a deny, the same contract `chat_access_allowed` holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoomAccess {
    /// Caller owns the room (`claims.user_id == room_id`).
    Host,
    /// Caller holds a booking in-window, or an unexpired host admission.
    Participant,
    Denied,
}

impl RoomAccess {
    pub fn allowed(self) -> bool {
        !matches!(self, RoomAccess::Denied)
    }

    /// Stable wire value parsed by `yjs-server.cjs`. `None` when denied.
    ///
    /// `&'static str` rather than `String` on purpose: these are a cross-process contract,
    /// and constants can't drift the way formatted strings can.
    pub fn role(self) -> Option<&'static str> {
        match self {
            RoomAccess::Host => Some("host"),
            RoomAccess::Participant => Some("participant"),
            RoomAccess::Denied => None,
        }
    }
}

/// Single source of truth for "may this caller be in this room right now?".
///
/// One round trip. The `users` row is needed regardless — deactivation is checked live
/// rather than from the token, because `Claims` deliberately carries no `deactivated_at`
/// and a token outlives a deactivation by up to its full lifetime. The booking and
/// admission checks ride along on that same query as correlated subqueries, and the
/// `NOT $2` guard means the host path never touches either one.
///
/// A missing `users` row and a deactivated one both yield `Denied`: this answers "may you
/// enter", and a deleted or suspended account may not.
pub async fn room_access(
    pool: &PgPool,
    claims: &Claims,
    room_id: i32,
) -> Result<RoomAccess, ApiError> {
    let caller_id = claims.user_id;
    let is_host = caller_id == room_id;

    let row = sqlx::query!(
        r#"SELECT
             u.deactivated_at IS NULL AS "active!",
             (NOT $2 AND EXISTS (
                 SELECT 1
                 FROM public.lawyer_time_slots s
                 WHERE s.lawyer_id = $3
                   -- `client_id` is nullable and NULL in practice: add_booked_slot binds
                   -- it as Option<i64>, so lawyer-created clientless 'booked' rows are
                   -- legal. `NULL = $4` is already NULL (never true), so this is
                   -- belt-and-braces against a future rewrite reaching for
                   -- IS NOT DISTINCT FROM and silently matching every clientless slot.
                   AND s.client_id IS NOT NULL
                   AND s.client_id = $4
                   AND s.status = 'booked'
                   -- A booking the lawyer has not confirmed is still a request: its client
                   -- knocks like a walk-in instead of entering on the calendar's word.
                   AND s.attorney_confirmed
                   AND now() >= s.start_time - make_interval(mins => $5)
                   AND now() <= s.end_time   + make_interval(mins => $6)
             )) AS "booked!",
             (NOT $2 AND EXISTS (
                 SELECT 1
                 FROM public.room_admissions a
                 WHERE a.room_id = $7
                   AND a.user_id = $1
                   AND a.expires_at > now()
             )) AS "admitted!"
           FROM public.users u
           WHERE u.id = $1"#,
        caller_id,
        is_host,
        i64::from(room_id),   // lawyer_time_slots.lawyer_id is bigint
        i64::from(caller_id), // lawyer_time_slots.client_id is bigint
        JOIN_GRACE_BEFORE_START_MINUTES,
        JOIN_GRACE_AFTER_END_MINUTES,
        room_id,
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id = caller_id, room_id, "[room-auth] access lookup failed");
        ApiError::Db(e)
    })?;

    let Some(row) = row else {
        return Ok(RoomAccess::Denied);
    };
    if !row.active {
        return Ok(RoomAccess::Denied);
    }
    if claims.role == "guest"
        && !crate::components::api::guest_links::guest_may_use_room(pool, claims, room_id).await?
    {
        return Ok(RoomAccess::Denied);
    }

    Ok(if is_host {
        RoomAccess::Host
    } else if row.booked || row.admitted {
        RoomAccess::Participant
    } else {
        RoomAccess::Denied
    })
}

/// Whether an account exists and has not been deactivated.
///
/// The presence socket gates its *upgrade* on this rather than on [`room_access`], because it
/// carries the knock/admit lobby: an unbooked client *must* be able to connect and knock, or
/// the host's Admit button could only ever confirm what the calendar already allowed and
/// walk-in consultations would stop working entirely. Entering the call is still gated: the
/// socket consults [`room_access`] to decide whether its `join` is accepted without a live
/// admit, and the Yjs document socket consults it too.
pub async fn account_is_active(pool: &PgPool, user_id: i32) -> Result<bool, ApiError> {
    let row = sqlx::query!(
        r#"SELECT deactivated_at IS NULL AS "active!" FROM public.users WHERE id = $1"#,
        user_id
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| {
        error!(error = ?e, user_id, "[room-auth] account lookup failed");
        ApiError::Db(e)
    })?;

    Ok(row.map(|r| r.active).unwrap_or(false))
}

/// Records a host's manual admission, so it survives a reconnect and is visible to the
/// out-of-process Yjs server. Upserts: re-admitting the same person refreshes the window.
///
/// Called from the presence socket's admit path. Failure is logged and swallowed by the
/// caller — a lost admission row degrades to "the client must knock again", which is
/// recoverable, whereas propagating the error would break the admit signal itself.
pub async fn record_admission(
    pool: &PgPool,
    room_id: i32,
    user_id: i32,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "INSERT INTO public.room_admissions (room_id, user_id, admitted_at, expires_at)
         VALUES ($1, $2, now(), now() + make_interval(hours => $3))
         ON CONFLICT (room_id, user_id) DO UPDATE
           SET admitted_at = now(),
               expires_at  = now() + make_interval(hours => $3)",
        room_id,
        user_id,
        ADMISSION_TTL_HOURS,
    )
    .execute(pool)
    .await
    .map(|_| ())
}

/// Need a Postgres with the schema loaded:
/// `DATABASE_URL=... cargo test --bins room_auth::db_tests -- --ignored`
#[cfg(test)]
mod db_tests {
    use nostr::{Keys, ToBech32};
    use sqlx::{Connection, PgPool};

    use super::*;
    use crate::components::authentication::global_auth::get_or_create_user;

    /// A lawyer, a client and one booking between them, now; dropping it deletes all three.
    struct Booking {
        pool: PgPool,
        lawyer_npub: String,
        client_npub: String,
        lawyer_id: i32,
        client_id: i32,
    }

    impl Booking {
        async fn now(confirmed: bool) -> Self {
            let url = std::env::var("DATABASE_URL").expect("DATABASE_URL for the ignored DB tests");
            let pool = PgPool::connect(&url).await.unwrap();
            let npub = || Keys::generate().public_key().to_bech32().unwrap();
            let (lawyer_npub, client_npub) = (npub(), npub());
            let lawyer_id = get_or_create_user(&pool, &lawyer_npub).await.unwrap().id;
            let client_id = get_or_create_user(&pool, &client_npub).await.unwrap().id;
            sqlx::query(
                "INSERT INTO lawyer_time_slots \
                   (lawyer_id, client_id, start_time, end_time, status, attorney_confirmed) \
                 VALUES ($1, $2, now() - interval '5 minutes', now() + interval '45 minutes', \
                         'booked', $3)",
            )
            .bind(i64::from(lawyer_id))
            .bind(i64::from(client_id))
            .bind(confirmed)
            .execute(&pool)
            .await
            .unwrap();
            Self {
                pool,
                lawyer_npub,
                client_npub,
                lawyer_id,
                client_id,
            }
        }

        async fn client_access(&self) -> RoomAccess {
            let claims = Claims {
                sub: self.client_npub.clone(),
                user_id: self.client_id,
                role: "client".into(),
                token_type: "access".into(),
                jti: None,
                approval_status: "approved".into(),
                exp: usize::MAX,
            };
            room_access(&self.pool, &claims, self.lawyer_id)
                .await
                .unwrap()
        }
    }

    impl Drop for Booking {
        // Own runtime and connection: the pool belongs to the test's runtime, which is
        // shutting down. lawyer_time_slots has no foreign keys, so its row goes explicitly.
        fn drop(&mut self) {
            let (lawyer, client) = (self.lawyer_npub.clone(), self.client_npub.clone());
            let lawyer_id = i64::from(self.lawyer_id);
            let _ = std::thread::spawn(move || {
                tokio::runtime::Runtime::new().unwrap().block_on(async {
                    let url = std::env::var("DATABASE_URL").unwrap();
                    let mut conn = sqlx::PgConnection::connect(&url).await.unwrap();
                    sqlx::query("DELETE FROM lawyer_time_slots WHERE lawyer_id = $1")
                        .bind(lawyer_id)
                        .execute(&mut conn)
                        .await
                        .unwrap();
                    sqlx::query("DELETE FROM users WHERE npub = ANY($1)")
                        .bind(vec![lawyer, client])
                        .execute(&mut conn)
                        .await
                        .unwrap();
                });
            })
            .join();
        }
    }

    #[actix_web::test]
    #[ignore = "needs DATABASE_URL"]
    async fn an_unconfirmed_booking_does_not_let_its_client_in() {
        let booking = Booking::now(false).await;
        assert_eq!(booking.client_access().await, RoomAccess::Denied);
    }

    #[actix_web::test]
    #[ignore = "needs DATABASE_URL"]
    async fn a_confirmed_booking_lets_its_client_in() {
        let booking = Booking::now(true).await;
        assert_eq!(booking.client_access().await, RoomAccess::Participant);
    }
}
