-- Host-set landing-page banner: a short headline and a hero image, editable from the Branding
-- tab. NULL means no banner. The headline is capped at 80 characters; the image is a PNG, JPEG
-- or WebP data URL of at most 2 MB decoded (2,800,000 characters encoded), and the handler
-- also verifies the bytes. Idempotent: safe to re-run.

ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS banner_headline TEXT;
ALTER TABLE public.host_branding ADD COLUMN IF NOT EXISTS banner_image_data_url TEXT;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_banner_headline_len CHECK (
            banner_headline IS NULL OR char_length(banner_headline) BETWEEN 1 AND 80
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE public.host_branding
        ADD CONSTRAINT host_branding_banner_image_valid CHECK (
            banner_image_data_url IS NULL OR (
                (banner_image_data_url LIKE 'data:image/png;base64,%'
                 OR banner_image_data_url LIKE 'data:image/jpeg;base64,%'
                 OR banner_image_data_url LIKE 'data:image/webp;base64,%')
                AND char_length(banner_image_data_url) <= 2800000
            )
        );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
