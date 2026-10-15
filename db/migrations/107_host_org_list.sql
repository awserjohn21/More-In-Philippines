-- Host-curated list of organizations shown on the landing page, published as a NIP-51-style
-- kind-30779 set signed by the Host operator key. `listed_orgs` holds the ordered coordinates
-- ("30778:<maintainer pubkey>:<slug>"); the last_list_* columns record the latest publish.
-- Idempotent: safe to re-run.

ALTER TABLE public.host_org_directory_state
    ADD COLUMN IF NOT EXISTS listed_orgs TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.host_org_directory_state
    ADD COLUMN IF NOT EXISTS last_list_event_id TEXT;
ALTER TABLE public.host_org_directory_state
    ADD COLUMN IF NOT EXISTS last_list_published_at TIMESTAMP WITH TIME ZONE;
