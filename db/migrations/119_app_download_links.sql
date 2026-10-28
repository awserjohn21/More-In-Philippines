-- One row per signed link the website gives out for the MoreInLaw Android APK
-- (GET /api/app/android). The handler counts the last 24 hours to cap each visitor at 5 links
-- and the whole site at 1,000, which keeps the R2 storage inside its free tier.
-- ip_hash is a salted SHA-256; the raw address is never stored.
--
-- Idempotent; no BEGIN/COMMIT.

CREATE TABLE IF NOT EXISTS public.app_download_links (
    id BIGSERIAL PRIMARY KEY,
    ip_hash TEXT NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_app_download_links_issued_at
    ON public.app_download_links (issued_at);
