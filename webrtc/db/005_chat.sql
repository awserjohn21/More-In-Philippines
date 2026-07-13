-- 005_chat.sql
-- WebSocket + Postgres chat replacing Nostr NIP-04 DMs.
--
-- Replaces the relay-only Nostr chat: messages are now persisted in our own
-- Postgres so confidentiality (no public metadata leak), durability (authoritative
-- copy) and compliance (enforceable retention/residency/audit) are under our control.
--
-- Server-side encryption-at-rest: message content is stored as AES-256-GCM
-- ciphertext + per-message nonce (see services/message_crypto.rs). The backend
-- holds the key (CHAT_ENCRYPTION_KEY) and decrypts on demand for display/compliance.

-- A 1:1 client<->lawyer conversation, keyed by the unordered pair of user ids.
-- Canonical ordering (user_a_id < user_b_id) + UNIQUE guarantees exactly one row
-- per pair regardless of who initiates.
CREATE TABLE IF NOT EXISTS public.conversations (
    id              BIGSERIAL    PRIMARY KEY,
    user_a_id       INTEGER      NOT NULL,   -- always the lower user id
    user_b_id       INTEGER      NOT NULL,   -- always the higher user id
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    last_message_at TIMESTAMPTZ,             -- denormalized for conversation-list sort
    CONSTRAINT conversations_user_order_chk CHECK (user_a_id < user_b_id),
    CONSTRAINT conversations_pair_key UNIQUE (user_a_id, user_b_id),
    FOREIGN KEY (user_a_id) REFERENCES public.users(id) ON DELETE CASCADE,
    FOREIGN KEY (user_b_id) REFERENCES public.users(id) ON DELETE CASCADE
);

ALTER TABLE public.conversations OWNER TO auto_admin;

CREATE TABLE IF NOT EXISTS public.chat_messages (
    id                 BIGSERIAL   PRIMARY KEY,
    conversation_id    BIGINT      NOT NULL,
    sender_user_id     INTEGER     NOT NULL,
    recipient_user_id  INTEGER     NOT NULL,   -- denormalized so unread/delivery need no join
    content_ciphertext BYTEA       NOT NULL,   -- AES-256-GCM ciphertext (includes GCM tag)
    content_nonce      BYTEA       NOT NULL,   -- 12-byte per-message nonce
    enc_version        SMALLINT    NOT NULL DEFAULT 1,  -- key/scheme rotation marker
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at       TIMESTAMPTZ,            -- set when pushed to a live recipient socket
    read_at            TIMESTAMPTZ,            -- set by mark-as-read
    FOREIGN KEY (conversation_id)   REFERENCES public.conversations(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_user_id)    REFERENCES public.users(id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE CASCADE
);

ALTER TABLE public.chat_messages OWNER TO auto_admin;

-- History pagination: newest-first within a conversation.
CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created
    ON public.chat_messages (conversation_id, created_at DESC, id DESC);

-- Unread counts per recipient (partial index keeps it small).
CREATE INDEX IF NOT EXISTS idx_chat_messages_unread
    ON public.chat_messages (recipient_user_id, read_at)
    WHERE read_at IS NULL;

-- Conversation-list lookups for a given user.
CREATE INDEX IF NOT EXISTS idx_conversations_user_a ON public.conversations (user_a_id);
CREATE INDEX IF NOT EXISTS idx_conversations_user_b ON public.conversations (user_b_id);

-- Retention (manual / future cron): delete messages older than the retention window.
-- Intentionally NOT automated in v1; the created_at index above keeps this cheap.
--   DELETE FROM public.chat_messages WHERE created_at < NOW() - INTERVAL '365 days';
