CREATE TABLE IF NOT EXISTS public.firmc_notes (
  id bigserial PRIMARY KEY,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
