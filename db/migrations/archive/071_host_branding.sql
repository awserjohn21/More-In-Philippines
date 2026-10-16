-- Host branding: instance-level white-labelling (product name, accent colours, icon/logo),
-- editable by Super Admin from the Host Dashboard.
--
-- Number claimed as 071, not 067: `teammate-a-dev` already holds 067-070
-- (nip58_badge_award, host_group_roster_state, account_badges_nostr_outbox,
-- host_org_directory_state). Checked against the remote branches rather than
-- Change-Code-docs.md, whose "next free number" line still said 067.
--
-- Singleton, exactly like `host_github_config` (047) -- one row, id = 1, seeded here so the
-- cache and the GET handler never special-case "table empty".
--
-- Every colour column carries a CHECK enforcing `#rrggbb`. The server validates these too
-- (`api::host_branding`), but they are published into CSS custom properties on `:root`, so a
-- value that escapes validation is a style-injection vector rather than a cosmetic bug. Two
-- independent gates is the right number for that.
--
-- NULL means "use the built-in default" for every field, which is why nothing is NOT NULL:
-- the seeded row is entirely NULL and the app renders exactly as it did before this migration.
--
-- Run this against the live database before rebuilding the Rust backend.
-- Idempotent: safe to re-run on an existing auto_db.

-- ---------------------------------------------------------------------------
-- A. host_branding -- singleton, dashboard-editable white-label configuration.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.host_branding (
    id SMALLINT PRIMARY KEY DEFAULT 1,

    -- Replaces "MIL - Online" in the wordmark, document titles and generated files.
    -- Length-capped in the database as well as the handler: it reaches a <title>, a PDF and
    -- the chat transcript header, none of which want an unbounded string.
    product_name TEXT,

    -- The three host-controllable palette tokens. Deliberately not the whole palette: the
    -- light and dark schemes were contrast-tuned by hand, and opening every token up discards
    -- that work and makes legibility the operator's problem.
    accent_color TEXT,
    sidebar_color TEXT,
    highlight_color TEXT,

    -- One of an allow-listed set of bundled icon names (validated in the handler against
    -- the shared BRAND_ICON_KEYS list). Never a path, a URL or arbitrary markup.
    icon_key TEXT,

    -- Optional uploaded logo, as a `data:image/...;base64,...` string. Same storage pattern as
    -- account badges and profile_pic_url -- a TEXT column rather than new blob infrastructure.
    -- Takes precedence over icon_key when present.
    logo_data_url TEXT,

    updated_by_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT host_branding_singleton CHECK (id = 1),
    CONSTRAINT host_branding_product_name_len CHECK (
        product_name IS NULL OR char_length(product_name) BETWEEN 1 AND 60
    ),
    CONSTRAINT host_branding_accent_hex CHECK (
        accent_color IS NULL OR accent_color ~ '^#[0-9a-fA-F]{6}$'
    ),
    CONSTRAINT host_branding_sidebar_hex CHECK (
        sidebar_color IS NULL OR sidebar_color ~ '^#[0-9a-fA-F]{6}$'
    ),
    CONSTRAINT host_branding_highlight_hex CHECK (
        highlight_color IS NULL OR highlight_color ~ '^#[0-9a-fA-F]{6}$'
    ),
    CONSTRAINT host_branding_icon_key_len CHECK (
        icon_key IS NULL OR char_length(icon_key) BETWEEN 1 AND 40
    )
);

-- Seed the singleton row, all-NULL: the instance keeps its built-in branding until a Super
-- Admin changes something.
INSERT INTO public.host_branding (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- B. The 'branding' dashboard tab -- deliberately NO persona_tab_permissions row.
-- ---------------------------------------------------------------------------
-- Branding is Super-Admin-only, the same class as 'accounts' and 'tab_permissions': it is
-- instance-wide configuration, not casework. That is expressed entirely in the code-defined
-- ceiling (TAB_ELIGIBILITY, mirrored in structs/tab_permissions.rs and tabCatalog.tsx), and a
-- row here would do nothing:
--
--   * `get_my_tab_permissions` short-circuits for super_admin and returns the eligible set
--     from code without reading this table at all;
--   * `tab_decision` returns true for super_admin, and refuses every other role at the
--     ceiling before the table is consulted;
--   * `TabPermissionsEditor` excludes Super-Admin-only tabs from its grid rather than drawing
--     permanently-dead checkboxes.
--
-- `github_config` (the closest precedent, also Super-Admin-only) carries no row for the same
-- reason. Stated here so the absence reads as a decision rather than an oversight.
