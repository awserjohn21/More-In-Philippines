-- Why a lawyer's verification was revoked, kept on the row so the lawyer's own status
-- (GET /api/lawyer_verification/status) can say it: the MoreInLaw phone app shows it in a "Why"
-- card. Until now the reason and the reviewer's note were only in the audit log. A fresh approval
-- clears them. Idempotent; no BEGIN/COMMIT.

ALTER TABLE public.lawyer_approval_requests
    ADD COLUMN IF NOT EXISTS revoked_reason VARCHAR(20),
    ADD COLUMN IF NOT EXISTS revoked_note TEXT,
    ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

DO $$ BEGIN
    ALTER TABLE public.lawyer_approval_requests
        ADD CONSTRAINT lawyer_approval_requests_revoked_reason_check
            CHECK (revoked_reason IN ('inactive', 'host_revoked', 'lost_device'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Lawyers revoked before this migration: their latest revoke event in the audit log says why.
UPDATE public.lawyer_approval_requests lar
   SET revoked_reason = ev.reason, revoked_note = ev.note, revoked_at = ev.occurred_at
  FROM (SELECT DISTINCT ON ((details->>'lawyer_user_id')::int)
               (details->>'lawyer_user_id')::int AS user_id,
               details->>'reason' AS reason,
               NULLIF(details->>'note', '') AS note,
               occurred_at
          FROM public.audit_logs
         WHERE event_type = 'lawyer.verification_revoked'
           AND details->>'lawyer_user_id' ~ '^[0-9]+$'
         ORDER BY (details->>'lawyer_user_id')::int, occurred_at DESC) ev
 WHERE lar.user_id = ev.user_id
   AND lar.verification_status IN ('revoked', 'compromised')
   AND lar.revoked_reason IS NULL
   AND ev.reason IN ('inactive', 'host_revoked', 'lost_device');

-- 092's trigger, extended: a fresh approval starts a fresh window and forgets the last revoke.
CREATE OR REPLACE FUNCTION public.lawyer_approval_requests_stamp_renewal() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.approval_status = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.approval_status IS DISTINCT FROM 'approved') THEN
    NEW.last_renewed_at := now();
    NEW.revoked_reason := NULL;
    NEW.revoked_note := NULL;
    NEW.revoked_at := NULL;
  END IF;
  RETURN NEW;
END $$;
