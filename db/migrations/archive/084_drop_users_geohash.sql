-- Drop users.geohash.
--
-- The column was never written. No Rust source and no entry in the .sqlx prepared-query cache
-- referenced it, and every row in the CI fixture holds NULL -- it has been dead storage since
-- it was added.
--
-- The thing that did handle location was POST /api/log_location, which took a geohash and
-- wrote it to stdout at info level: unauthenticated, called by nothing in the frontend, and
-- captured into the container's logs, which carry no rotation policy in
-- docker-compose.deploy.yaml. That endpoint is removed in the same change as this migration.
-- A geohash at precision 9 resolves to roughly a five-metre square, so this was not the
-- "approximate" location its doc comment claimed.
--
-- Additive-safe: dropping a column no code reads cannot break a rollback to the previous
-- image, which never selected it either.

ALTER TABLE public.users DROP COLUMN IF EXISTS geohash;
