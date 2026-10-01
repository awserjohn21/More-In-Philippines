-- Schema housekeeping, additive half (phase 1 of the users / matters refactor).
--
--   A. Copy the lawyer_badges rows that never reached account_badges.
--   B. Give invoices / btcpay_onchain_payments / tickets the lawyer_id foreign key they never had.
--   C. Index the account_badges Nostr outbox poll, which 069 forgot.
--
-- ADDITIVE ONLY: nothing here drops or rewrites existing data, so it is safe to apply to the
-- shared LAN DB as-is. The destructive half (dropping lawyer_badges and split_payment_sessions)
-- is deliberately a separate file, 074, because SHARED_DB_CATCHUP.md withholds those drops from
-- shared: split_payment_sessions holds 19 real rows there and payment_session_id 8 values.
--
-- Idempotent, and safe to replay on top of a webrtc/db/dump.sql that already carries the
-- mirror of this file (CI does exactly that). No BEGIN/COMMIT: deploy-migrate.sh supplies
-- the transaction.
--
-- Number 073: 066 is session_documents, 071 host_branding, 072 user_guided_tour.

-- ---------------------------------------------------------------------------
-- A. lawyer_badges -> account_badges.
-- ---------------------------------------------------------------------------
-- 018's one-time copy ran before three approved lawyers were badged, so they exist only in
-- lawyer_badges and already 404 on GET /api/account/badge. This must land before 074 drops
-- the table, or that becomes permanent.
--
-- Differs from 018 on purpose: 018 copies any npub with no ACTIVE account_badges row, which
-- would resurrect a badge someone deliberately revoked. This copies only npubs with no
-- account_badges row AT ALL.
--
-- Delivery status follows 069's rule: a row that already carries nostr_event_id was published
-- under the old synchronous call, so it is 'delivered' and the outbox worker leaves it alone.
-- A row without one is 'pending', so the outbox worker will publish it to relays once deployed.
DO $$ BEGIN
  IF to_regclass('public.lawyer_badges') IS NOT NULL THEN
    INSERT INTO public.account_badges
      (npub, badge_type, issued_at, badge_image, submission_id, badge_version,
       nostr_event_id, nostr_delivery_status)
    SELECT lb.npub, 'lawyer', lb.issued_at, lb.badge_image, lb.submission_id,
           lb.badge_version, lb.nostr_event_id,
           CASE WHEN lb.nostr_event_id IS NOT NULL THEN 'delivered' ELSE 'pending' END
    FROM public.lawyer_badges lb
    WHERE NOT EXISTS (
      SELECT 1 FROM public.account_badges ab WHERE ab.npub = lb.npub
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- B. Missing lawyer_id foreign keys.
-- ---------------------------------------------------------------------------
-- These three tables were the "class 3" tables in api/user_deletion.rs: no FK, so deleting a
-- user orphaned their rows silently and the code had to remember to delete them by hand.
--
-- ON DELETE CASCADE matches what user_deletion already does by hand. It is re-pointed at
-- lawyer_profiles(user_id) when that table exists (phase 5).
--
-- Added NOT VALID, then validated separately: invoices and btcpay_onchain_payments are payment
-- ledgers, and this migration must not delete a money row to make a constraint fit. If a
-- database does hold orphans, the constraint still guards every new row, VALIDATE is skipped
-- with a NOTICE, and the orphans can be inspected and dealt with by a human.
DO $$ BEGIN
  ALTER TABLE public.invoices
    ADD CONSTRAINT invoices_lawyer_id_fkey
    FOREIGN KEY (lawyer_id) REFERENCES public.users(id) ON DELETE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.btcpay_onchain_payments
    ADD CONSTRAINT btcpay_onchain_payments_lawyer_id_fkey
    FOREIGN KEY (lawyer_id) REFERENCES public.users(id) ON DELETE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- `tickets` was renamed to `case_documents` by 076, leaving a view under the old name, so on a
-- database that already has 076 (a replay, or a schema snapshot taken after it) the real table is
-- `case_documents`. The constraint goes on whichever one is actually a table.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'tickets' AND c.relkind = 'r') THEN
    ALTER TABLE public.tickets
      ADD CONSTRAINT tickets_lawyer_id_fkey
      FOREIGN KEY (lawyer_id) REFERENCES public.users(id) ON DELETE CASCADE NOT VALID;
  ELSIF to_regclass('public.case_documents') IS NOT NULL THEN
    ALTER TABLE public.case_documents
      ADD CONSTRAINT case_documents_lawyer_id_fkey
      FOREIGN KEY (lawyer_id) REFERENCES public.users(id) ON DELETE CASCADE NOT VALID;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.invoices VALIDATE CONSTRAINT invoices_lawyer_id_fkey;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE NOTICE 'invoices_lawyer_id_fkey left NOT VALID: orphan rows exist (SELECT id FROM invoices i WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = i.lawyer_id))';
END $$;

DO $$ BEGIN
  ALTER TABLE public.btcpay_onchain_payments VALIDATE CONSTRAINT btcpay_onchain_payments_lawyer_id_fkey;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE NOTICE 'btcpay_onchain_payments_lawyer_id_fkey left NOT VALID: orphan rows exist';
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'tickets' AND c.relkind = 'r') THEN
    ALTER TABLE public.tickets VALIDATE CONSTRAINT tickets_lawyer_id_fkey;
  ELSIF to_regclass('public.case_documents') IS NOT NULL THEN
    ALTER TABLE public.case_documents VALIDATE CONSTRAINT case_documents_lawyer_id_fkey;
  END IF;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE NOTICE 'the tickets/case_documents lawyer_id foreign key left NOT VALID: orphan rows exist';
END $$;

-- ---------------------------------------------------------------------------
-- C. Index for the badge outbox poll.
-- ---------------------------------------------------------------------------
-- nostr_badge_outbox.rs claims WHERE nostr_delivery_status IN ('pending','failed') AND
-- nostr_next_attempt_at <= NOW() ORDER BY nostr_next_attempt_at. Same shape as
-- idx_support_tickets_github_outbox, which 069 did not copy.
CREATE INDEX IF NOT EXISTS idx_account_badges_nostr_outbox
    ON public.account_badges (nostr_next_attempt_at)
    WHERE nostr_delivery_status IN ('pending', 'failed');
