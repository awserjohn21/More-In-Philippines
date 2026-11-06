-- The one logo a Host's organization shows outside the app: on the relay picture, in the mobile
-- app and on stamped documents. It is the icon on a palette-colour tile, drawn in one of the
-- two icon colours the Host already set (light-surface or dark-surface, 129). It replaces the
-- per-theme tile colours 128 added, icon_bg_light and icon_bg_dark: those columns stay but
-- nothing reads them, and a later migration drops them once no deployed code does.
-- A `_dark` tile colour is the dark-mode shade of that palette colour: it differs from the light
-- one only where the Host has left the colour at its built-in default.
-- NULL tile colour is the accent; NULL tile ink is the dark-surface icon colour.
-- Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_tile_bg TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_tile_ink TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_tile_bg_check CHECK (
            icon_tile_bg IS NULL
            OR icon_tile_bg IN (
                'accent', 'sidebar', 'highlight',
                'accent_dark', 'sidebar_dark', 'highlight_dark',
                'black', 'white'
            )
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_tile_ink_check CHECK (
            icon_tile_ink IS NULL OR icon_tile_ink IN ('light', 'dark')
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
