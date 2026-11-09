-- The colour a Host's icon is drawn in, per theme, next to the tile colour 128 added. It is a
-- palette token, not a hex value, so the icon follows later palette edits. NULL or 'auto' means
-- white or black, whichever contrasts better with the tile: what every icon did before this.
-- Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_ink_light TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS icon_ink_dark TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_ink_light_check CHECK (
            icon_ink_light IS NULL
            OR icon_ink_light IN ('auto', 'accent', 'sidebar', 'highlight', 'black', 'white')
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_icon_ink_dark_check CHECK (
            icon_ink_dark IS NULL
            OR icon_ink_dark IN ('auto', 'accent', 'sidebar', 'highlight', 'black', 'white')
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
