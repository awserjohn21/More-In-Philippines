-- 140_lawyer_xbtpay_accounts.sql
--
-- A lawyer can make their XBTPay login from the Wallet tab ("Create my XBTPay account"). The
-- paywall asks XBTPay to create the user without a password and records it here, one row per
-- lawyer, so the button is offered only once and later visits show which email they used. No
-- password or set-password link is ever stored: the lawyer sets the password in XBTPay.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.lawyer_xbtpay_accounts (
    lawyer_id integer PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    email text NOT NULL,
    xbtpay_user_id text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now()
);
