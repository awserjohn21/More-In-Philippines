-- Registry of the MoreInLaw organizations (Hosts) the maintainer instance vouches for.
--
-- Until now each instance signed its OWN kind-30778 directory entry with the maintainer key
-- (AUTODRAFTER_SECRET), so every Host held the key that says "this is a genuine MoreInLaw organization".
-- From here only the maintainer instance holds it: Hosts apply with a kind-30779 registration signed by
-- their own operator key, the maintainer instance reads those in as 'pending', proves the Host controls the
-- URL it claims (GET <api>/api/host_identity must answer with the same slug and operator npub), and a Super
-- Admin approves. Only then is the maintainer-signed 30778 entry published for the row.
--
-- Public values only. Secrets (HOST_OPERATOR_NSEC, HOST_GITHUB_TOKEN, JWT_SECRET, AUTODRAFTER_SECRET)
-- never belong here, and branding stays live on each instance at /api/host_branding.
--
-- portal_url is an origin: https, no path, no trailing slash. The phone app compares it exactly against the
-- `server` tag it signs into a login, so a stray slash would break sign-in for the whole organization.
--
-- host_org_directory_state (070) is left in place and no longer written: dropping it is a later migration,
-- so a rolled-back image still boots.
--
-- Only the maintainer instance fills this table; on any other instance it exists and stays empty.
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

CREATE TABLE IF NOT EXISTS public.host_organizations (
    id                      serial PRIMARY KEY,
    slug                    text NOT NULL,
    name                    text NOT NULL,
    portal_url              text NOT NULL,
    api_url                 text,
    operator_npub           text NOT NULL,
    relays                  text[] NOT NULL,
    geohash                 text,
    status                  text NOT NULL DEFAULT 'pending',
    url_verified_at         timestamp with time zone,
    registration_event_id   text NOT NULL,
    registration_created_at timestamp with time zone NOT NULL,
    directory_event_id      text,
    directory_published_at  timestamp with time zone,
    created_by_user_id      integer REFERENCES public.users(id) ON DELETE SET NULL,
    updated_by_user_id      integer REFERENCES public.users(id) ON DELETE SET NULL,
    created_at              timestamp with time zone NOT NULL DEFAULT now(),
    updated_at              timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT host_organizations_slug_key UNIQUE (slug),
    CONSTRAINT host_organizations_portal_url_key UNIQUE (portal_url),
    CONSTRAINT host_organizations_operator_npub_key UNIQUE (operator_npub),
    CONSTRAINT host_org_slug_format CHECK (slug ~ '^[a-z0-9-]{2,63}$'),
    CONSTRAINT host_org_name_len CHECK (char_length(name) BETWEEN 1 AND 120),
    CONSTRAINT host_org_portal_https CHECK (portal_url ~ '^https://[^/?#]+$'),
    CONSTRAINT host_org_api_https CHECK (api_url IS NULL OR api_url ~ '^https://[^?#]*[^/?#]$'),
    CONSTRAINT host_org_npub_format CHECK (operator_npub ~ '^npub1[02-9ac-hj-np-z]{58}$'),
    CONSTRAINT host_org_relays_count CHECK (cardinality(relays) BETWEEN 1 AND 10),
    CONSTRAINT host_org_geohash_format CHECK (geohash IS NULL OR geohash ~ '^[0-9b-hjkmnp-z]{1,12}$'),
    CONSTRAINT host_org_status CHECK (status IN ('pending', 'active', 'suspended', 'removed'))
);

CREATE INDEX IF NOT EXISTS host_organizations_active_idx
    ON public.host_organizations (status) WHERE status = 'active';
