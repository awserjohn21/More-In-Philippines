-- 138_room_guest_sessions.sql
--
-- A lawyer's guest link becomes one shared link for anyone: each person who opens it gets their own
-- row here (keyed by their throwaway key), so a reload can rejoin and leaving, revoking or ending
-- the meeting can sign out each guest on their own. The single-guest columns on room_guest_links
-- (guest_user_id, guest_npub, used_at, last_seen_at) stay but are no longer written; they drop in a
-- later migration, one deploy after the code stops reading them.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS public.room_guest_sessions (
    id bigserial PRIMARY KEY,
    link_id bigint NOT NULL REFERENCES public.room_guest_links(id) ON DELETE CASCADE,
    guest_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
    guest_npub text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    last_seen_at timestamp with time zone NOT NULL DEFAULT now(),
    closed_at timestamp with time zone,
    closed_reason character varying(20),
    CONSTRAINT room_guest_sessions_closed_reason_check
        CHECK (closed_reason IS NULL OR closed_reason IN ('left', 'revoked', 'session_ended')),
    CONSTRAINT room_guest_sessions_link_npub_key UNIQUE (link_id, guest_npub)
);

CREATE INDEX IF NOT EXISTS idx_room_guest_sessions_guest_user
    ON public.room_guest_sessions (guest_user_id) WHERE guest_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_room_guest_sessions_link_open
    ON public.room_guest_sessions (link_id) WHERE closed_at IS NULL;

-- Links already used keep working: their guest becomes a session.
INSERT INTO public.room_guest_sessions (link_id, guest_user_id, guest_npub, created_at, last_seen_at)
SELECT id, guest_user_id, guest_npub, COALESCE(used_at, created_at), COALESCE(last_seen_at, created_at)
FROM public.room_guest_links
WHERE guest_npub IS NOT NULL AND closed_at IS NULL
ON CONFLICT (link_id, guest_npub) DO NOTHING;
