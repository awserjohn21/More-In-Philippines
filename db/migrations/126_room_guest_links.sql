-- Guest links into a lawyer's video room. A lawyer makes a link; the first person to open it gets a
-- throwaway `guest` account bound to it, knocks, and is admitted by the lawyer like any client.
-- Only the SHA-256 of the link token is stored. A link stops working when it expires unused, the
-- guest has been gone 10 minutes (last_seen_at stops moving), the lawyer revokes it, or the session ends.
-- The role CHECK is rewritten with the full list, guest added.
-- Idempotent: safe to re-run.

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE public.users
    ADD CONSTRAINT users_role_check
    CHECK (role IN ('client', 'lawyer', 'paralegal', 'tech', 'host', 'guest'));

CREATE TABLE IF NOT EXISTS public.room_guest_links (
    id bigserial PRIMARY KEY,
    room_id integer NOT NULL REFERENCES public.rooms(room_id) ON DELETE CASCADE,
    token_hash character(64) NOT NULL UNIQUE,
    created_by integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    expires_at timestamp with time zone NOT NULL,
    guest_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
    guest_npub text,
    used_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_reason character varying(20),
    CONSTRAINT room_guest_links_closed_reason_check
        CHECK (closed_reason IS NULL OR closed_reason IN ('revoked', 'session_ended', 'left')),
    CONSTRAINT room_guest_links_expiry_check CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_room_guest_links_room_open
    ON public.room_guest_links (room_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_room_guest_links_guest_user
    ON public.room_guest_links (guest_user_id) WHERE guest_user_id IS NOT NULL;
