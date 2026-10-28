-- Organization federation: every instance keeps its own list of MoreInLaw organizations.
-- federation_orgs holds each org's signed kind-30779 registration and whether its address was
-- proved; org_verifications is this Host's private "I verified this org" list (notes never
-- leave the instance); peer_verification_lists caches the signed lists approved peers serve us;
-- federation_state is the sync/publish bookkeeping singleton.
--
-- Idempotent; no BEGIN/COMMIT.

CREATE TABLE IF NOT EXISTS public.federation_orgs (
    id BIGSERIAL PRIMARY KEY,
    operator_pubkey TEXT NOT NULL CHECK (operator_pubkey ~ '^[0-9a-f]{64}$'),
    slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9-]{2,63}$'),
    name TEXT NOT NULL,
    portal_url TEXT NOT NULL,
    api_url TEXT,
    picture TEXT,
    relays TEXT[] NOT NULL DEFAULT '{}',
    registration_event JSONB,
    registration_created_at BIGINT,
    source TEXT NOT NULL CHECK (source IN ('relay', 'peer_set', 'manual', 'hello', 'self')),
    proof_status TEXT NOT NULL DEFAULT 'unchecked'
        CHECK (proof_status IN ('unchecked', 'proved', 'failed')),
    proved_at TIMESTAMPTZ,
    proof_error TEXT,
    peer_status TEXT NOT NULL DEFAULT 'none'
        CHECK (peer_status IN ('none', 'pending', 'active', 'blocked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (operator_pubkey, slug)
);

CREATE TABLE IF NOT EXISTS public.org_verifications (
    org_id BIGINT PRIMARY KEY REFERENCES public.federation_orgs (id) ON DELETE CASCADE,
    verified_by BIGINT REFERENCES public.users (id) ON DELETE SET NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.peer_verification_lists (
    org_id BIGINT PRIMARY KEY REFERENCES public.federation_orgs (id) ON DELETE CASCADE,
    event JSONB NOT NULL,
    coords TEXT[] NOT NULL DEFAULT '{}',
    list_created_at BIGINT NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.federation_state (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    last_published_set_id TEXT,
    last_published_coords TEXT[] NOT NULL DEFAULT '{}',
    last_sync_at TIMESTAMPTZ,
    last_sync_error TEXT
);

INSERT INTO public.federation_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
