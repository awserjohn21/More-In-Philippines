-- Bookkeeping for the NIP-51 kind-30000 "host group roster" (Follow Set), signed
-- by HOST_OPERATOR_NSEC and published to HOST_BADGE_RELAYS -- same trust model as
-- the kind-30777 lawyer badge (webrtc/src-rust/src/components/services/
-- nostr_badge.rs). See webrtc/docs/nostr/nostr-nips-and-kinds.md.
--
-- Membership itself is NOT stored here -- it is derived at publish time from
-- the same non-deactivated/valid-npub account filter as
-- GET /api/superadmin/accounts, so there is nothing to keep in sync. This
-- table only remembers the result of the last publish, so the admin panel can
-- show "last published <time>, N members" without a relay round-trip.
--
-- Singleton row (id fixed to 1), same pattern as host_github_config
-- (047_ticket_target_repo.sql).
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql, which
-- is what fresh containers load. Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS public.host_group_roster_state (
    id SMALLINT PRIMARY KEY DEFAULT 1,
    last_event_id TEXT,
    last_published_at TIMESTAMP WITH TIME ZONE,
    member_count INTEGER NOT NULL DEFAULT 0,
    updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    CONSTRAINT host_group_roster_state_singleton CHECK (id = 1)
);

-- Seed the singleton row so the GET handler never has to special-case "table empty".
INSERT INTO public.host_group_roster_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
