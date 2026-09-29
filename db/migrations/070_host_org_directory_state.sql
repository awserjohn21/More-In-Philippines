-- Bookkeeping for the proprietary kind-30778 "org directory" event -- maintainer-signed
-- (AUTODRAFTER_SECRET), published to HOST_BADGE_RELAYS, completing the two-tier signing
-- model alongside the kind-30777 lawyer badge (Host-signed) and kind-30000 host-group
-- roster. See webrtc/docs/nostr/nostr-nips-and-kinds.md and
-- webrtc/docs/badges/lawyer-badge-architecture.md.
--
-- Directory content itself is NOT stored here -- it is derived at publish time from
-- HOST_ORG_SLUG/HOST_ORG_NAME/HOST_ORG_URL env vars and the Host operator pubkey. This
-- table only remembers the result of the last publish, same pattern as
-- host_group_roster_state (068_host_group_roster_state.sql).
--
-- NOTE ON MIGRATION NUMBERING: allocated as 070 against the tree at time of writing
-- (highest present: 069; 066 absent, likely claimed by an in-flight branch not in this
-- tree). Per webrtc/docs/Change-Code-docs.md, check the live GitHub issue-comment
-- registry (#253) before merging -- renumbering is safe file-rename churn since there is
-- no migration-tracking table, but this number has NOT been cross-checked against that
-- registry from this environment.
--
-- Mirrored verbatim (minus this header) at the end of webrtc/db/dump.sql, which is what
-- fresh containers load. Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS public.host_org_directory_state (
    id SMALLINT PRIMARY KEY DEFAULT 1,
    last_event_id TEXT,
    last_published_at TIMESTAMP WITH TIME ZONE,
    updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    CONSTRAINT host_org_directory_state_singleton CHECK (id = 1)
);

-- Seed the singleton row so the future GET handler never has to special-case "table empty".
INSERT INTO public.host_org_directory_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
