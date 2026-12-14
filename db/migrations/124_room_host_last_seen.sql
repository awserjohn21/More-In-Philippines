-- When a lawyer's open app last pinged the heartbeat. "Online" on the client Dashboard means a
-- ping within the last 150 seconds; NULL means never or logged out. Replaces reading
-- rooms.active, which only a fresh login set and a closed tab never cleared.
-- Idempotent: safe to re-run.

ALTER TABLE public.rooms ADD COLUMN IF NOT EXISTS host_last_seen_at timestamptz;
