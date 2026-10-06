-- Objects waiting to be deleted from storage.
--
-- The identity bucket enforces a locked retention policy, so an object cannot be deleted for
-- about six months after upload. The evidence sweep therefore clears the database pointers at
-- decision + grace, which makes the files unreachable through the app, and queues the object
-- here with the earliest time the bucket will accept the delete. Queueing and clearing happen
-- in one transaction, so neither can be left without the other.
--
-- `bucket` is the logical bucket (not the deployment's bucket name, which varies by
-- environment). Only 'identity' has a worker so far.

CREATE TABLE IF NOT EXISTS public.evidence_deletion_queue (
    id           bigserial PRIMARY KEY,
    bucket       text NOT NULL,
    object_key   text NOT NULL,
    source       text NOT NULL,
    enqueued_at  timestamptz NOT NULL DEFAULT now(),
    delete_after timestamptz NOT NULL,
    deleted_at   timestamptz,
    CONSTRAINT evidence_deletion_queue_bucket_check CHECK (bucket IN ('identity')),
    CONSTRAINT evidence_deletion_queue_object_unique UNIQUE (bucket, object_key)
);

CREATE INDEX IF NOT EXISTS idx_evidence_deletion_queue_due
    ON public.evidence_deletion_queue (delete_after)
    WHERE deleted_at IS NULL;
