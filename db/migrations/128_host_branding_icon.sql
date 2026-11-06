-- Recolourable organisation icon. A Host can now mark the stored logo as an `icon` (a white,
-- transparent-background PNG) instead of a plain `image`, and choose which brand colour it sits
-- on in light and in dark mode. The colour is stored as a token, not a hex value, so the icon
-- follows later palette edits. NULL token means `accent`. Existing rows stay `image`.
-- Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS logo_kind TEXT NOT NULL DEFAULT 'image';
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_bg_light TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_bg_dark TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_logo_kind_check CHECK (logo_kind IN ('image', 'icon'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_bg_light_check CHECK (
            icon_bg_light IS NULL
            OR icon_bg_light IN ('accent', 'sidebar', 'highlight', 'black', 'white')
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_bg_dark_check CHECK (
            icon_bg_dark IS NULL
            OR icon_bg_dark IN ('accent', 'sidebar', 'highlight', 'black', 'white')
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
