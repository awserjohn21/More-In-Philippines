-- A client's own bookings, newest or oldest first: what My Consultations and the client Home card
-- read (GET /db_api/my_client_bookings and its /summary). Until now lawyer_time_slots had no index
-- leading with client_id, so every one of those lookups scanned every booking on the platform.
-- (start_time, id) is also the page cursor's order, so "Load more" walks the index directly.
--
-- Idempotent; no BEGIN/COMMIT. Plain CREATE INDEX: CI forbids CONCURRENTLY, and the table is small
-- enough that the brief write lock is harmless.

CREATE INDEX IF NOT EXISTS idx_lawyer_time_slots_client_start
    ON public.lawyer_time_slots (client_id, start_time, id);
