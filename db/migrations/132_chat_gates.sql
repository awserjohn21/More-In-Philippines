-- 132_chat_gates.sql
--
-- Whether a lawyer lets a pro bono client message them. A client with a pro bono request to a
-- lawyer can only read that lawyer's messages until the lawyer taps Allow chat; no row means not
-- allowed. A pair with no request is never gated, so the table holds only the lawyer's choices.
-- Re-runnable.

CREATE TABLE IF NOT EXISTS public.chat_gates (
    lawyer_id integer NOT NULL,
    client_id integer NOT NULL,
    allowed boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_gates_pkey PRIMARY KEY (lawyer_id, client_id),
    CONSTRAINT chat_gates_lawyer_id_fkey FOREIGN KEY (lawyer_id) REFERENCES public.users(id) ON DELETE CASCADE,
    CONSTRAINT chat_gates_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.users(id) ON DELETE CASCADE
);
