-- Per-user trust level overrides for workflow actions
-- Defaults are defined in code (lib/workflows/trustDefaults.ts)

CREATE TABLE IF NOT EXISTS public.trust_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  action TEXT NOT NULL,
  trust_level TEXT NOT NULL DEFAULT 'confirm'
    CHECK (trust_level IN ('auto', 'confirm', 'deny')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, action)
);

ALTER TABLE public.trust_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY trust_config_own ON public.trust_config FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
