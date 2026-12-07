-- 141_host_branding_org_icon.sql
--
-- A Host can upload a separate organization icon for a distinct identity outside the app: a
-- different background, or a logo that carries the brand name. It is the picture the organization
-- list and relays show, and with org_icon_everywhere on it also replaces the logo across the
-- instance. NULL means the Host has none and the normal logo or icon is used. Re-runnable;
-- additive only.
--
-- The icon is served as uploaded (no tile, no recolouring), so it is stored as a data URL checked
-- by the same rules as logo_data_url.

ALTER TABLE public.host_branding
    ADD COLUMN IF NOT EXISTS org_icon_data_url text,
    ADD COLUMN IF NOT EXISTS org_icon_everywhere boolean NOT NULL DEFAULT false;
