-- Durable record of a host admitting someone into their video room.
--
-- Room access is otherwise decided by the calendar: a client may enter when they hold a
-- 'booked' lawyer_time_slots row inside a grace window (see
-- authentication/room_auth.rs). That alone would silently delete a shipped feature --
-- the knock/admit lobby in websockets/video_conference.rs, where a lawyer can hand a
-- room link to a walk-in and let them in by hand. Booking-gating the socket means an
-- unbooked client can never knock, so the lawyer's Admit button could only ever confirm
-- what the calendar already allowed, never override it.
--
-- This table is that override. AdmitOrDeny writes a row when the host admits a peer, and
-- room_auth treats an unexpired row as equivalent to a booking. It also removes a
-- reconnect hazard: without it, a client whose call overran the post-slot grace window
-- would be denied on the next network flip and dropped from a live session the lawyer
-- explicitly wanted them in.
--
-- Deliberately not a general "room membership" table. Rows are short-lived, scoped to one
-- admission decision, and carry no history -- re-admitting the same person overwrites.
--
-- Idempotent: safe to run on an existing auto_db.

CREATE TABLE IF NOT EXISTS public.room_admissions (
    -- rooms.room_id is the owning lawyer's users.id (rooms_room_id_fkey). Cascade so a
    -- deleted lawyer takes their admissions with them.
    room_id INTEGER NOT NULL REFERENCES public.rooms(room_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    admitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Absolute, not a TTL computed at read time: an admission must expire even if the
    -- backend restarts, and the sweep below is advisory rather than load-bearing.
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    -- One live admission per person per room; re-admitting refreshes it in place.
    CONSTRAINT room_admissions_pk PRIMARY KEY (room_id, user_id)
);

-- room_auth's lookup is (room_id, user_id, expires_at > now()). The PK covers the first
-- two; this partial index keeps the expiry filter from widening into a heap probe on
-- rooms with many stale rows.
CREATE INDEX IF NOT EXISTS idx_room_admissions_active
    ON public.room_admissions (room_id, user_id, expires_at);
