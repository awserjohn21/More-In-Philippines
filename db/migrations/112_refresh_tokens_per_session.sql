-- One refresh_tokens row per sign-in, not per user.
--
-- UNIQUE (user_id) let an account hold one session: every login, invite redemption and refresh
-- overwrote the row, so signing in on a second browser or device signed the first one out the next
-- time its 5-minute access token renewed (its refresh got "Refresh token mismatch"). Multi-device chat
-- and "Sign out everywhere" both assume several live sessions. The backend now inserts a row per
-- sign-in, rotates and logs out by jti, and still ends every row for sign-out-everywhere,
-- deactivation, deletion and revocation.
--
-- ROLLBACK. The image before this release upserts with ON CONFLICT (user_id), which needs this
-- constraint. Rolling back past this migration therefore needs it restored first, keeping each
-- user's newest session:
--   DELETE FROM refresh_tokens r USING refresh_tokens newer
--    WHERE newer.user_id = r.user_id AND (newer.created_at, newer.id) > (r.created_at, r.id);
--   ALTER TABLE refresh_tokens ADD CONSTRAINT refresh_tokens_unique UNIQUE (user_id);
--
-- Idempotent. No BEGIN/COMMIT: deploy-migrate.sh supplies the transaction.

ALTER TABLE public.refresh_tokens DROP CONSTRAINT IF EXISTS refresh_tokens_unique;

-- The lookup key for refresh and logout. jtis are random UUIDs, so existing rows cannot collide.
CREATE UNIQUE INDEX IF NOT EXISTS refresh_tokens_token_hash_key ON public.refresh_tokens (token_hash);

-- What the unique constraint used to provide: sign-out-everywhere, deactivation and login cleanup
-- all delete by user.
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON public.refresh_tokens (user_id);
