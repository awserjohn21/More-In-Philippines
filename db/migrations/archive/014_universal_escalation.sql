-- Universal escalation: any authenticated role may file a support ticket, with Debian
-- reportbug-style severities and auto-collected diagnostic context.
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.support_tickets
  DROP CONSTRAINT IF EXISTS support_tickets_reporter_role_check;

ALTER TABLE public.support_tickets
  ADD CONSTRAINT support_tickets_reporter_role_check
    CHECK (reporter_role IN ('client', 'lawyer', 'paralegal', 'tech_admin', 'super_admin'));

ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS severity VARCHAR(10) NOT NULL DEFAULT 'normal';

DO $$ BEGIN
  ALTER TABLE public.support_tickets
    ADD CONSTRAINT support_tickets_severity_check
      CHECK (severity IN ('critical', 'grave', 'serious', 'normal', 'minor', 'wishlist'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Auto-collected browser/route/app-version/recent-console-errors payload from the
-- universal EscalationWidget. May contain PII (route, user agent, error text) -- the
-- platform is operator-readable for compliance, same posture as chat-at-rest. Treat as
-- fully untrusted: never interpolate into logs unescaped, size-capped at the app layer
-- (~16 KB) before insert.
ALTER TABLE public.support_tickets
  ADD COLUMN IF NOT EXISTS diagnostic_context JSONB;

-- is_urgent (added in migration 007) is kept as-is -- the SLA worker filters on it and
-- it is now derived server-side from severity at write time (severity IN
-- ('critical','grave','serious')) rather than accepted from the client.