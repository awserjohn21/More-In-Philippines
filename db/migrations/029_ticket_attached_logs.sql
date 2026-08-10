-- Ticketing revamp: structured log attachment on support tickets.
--
-- Replaces the free-text "paste your logs" field with two auto-collected log sets, stored
-- together in one JSONB envelope:
--
--   { "mode": "latest_error" | "last_20",
--     "collected_at": <ISO-8601 timestamptz>,
--     "client": [ { "ts", "level", "message", "source" } ],  -- sent by the browser
--     "server": [ { "ts", "level", "target", "message" } ] } -- snapshotted server-side in
--                                                            -- create_ticket from the
--                                                            -- in-process WARN+ ring buffer
--
-- The server half is never sent by, nor readable by, the reporter's client: create_ticket
-- takes the snapshot itself from services::log_ring_buffer. There is no logs endpoint.
--
-- log_text (migration 007) is deliberately KEPT and untouched -- pre-revamp tickets still
-- carry pasted text there, and the detail modal renders it as a "legacy" section. New
-- submissions leave it NULL.
--
-- PII posture: identical to diagnostic_context (see migration 014). These are raw log lines,
-- readable by tab-guarded tech admins and forwarded to the (always-private) maintainer
-- escalation repo on escalate. The app layer redacts sensitive field names, scrubs
-- nsec1/Bearer/JWT-prefixed values, caps each entry at 1000 chars and each snapshot at
-- ~16 KB before insert. Treat as fully untrusted: never interpolate into logs unescaped.
--
-- Nullable with no default, so every pre-existing row reads NULL and every legacy write path
-- keeps working unchanged. Must run after 007_tech_admin_tickets.sql.
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS attached_logs JSONB;

-- Structural guard only -- the app layer is the primary validator (same split as the
-- severity CHECK added by 014); this catches app bugs writing a malformed envelope.
DO $$ BEGIN
  ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_attached_logs_check
      CHECK (
        attached_logs IS NULL
        OR (
          jsonb_typeof(attached_logs) = 'object'
          AND attached_logs->>'mode' IN ('latest_error', 'last_20')
        )
      );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- No index: attached_logs is only ever fetched by primary key (GET /api/tickets/{id}) and is
-- never a filter or join key. The board listing selects (attached_logs IS NOT NULL) instead
-- of the payload itself.
