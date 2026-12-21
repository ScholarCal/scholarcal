-- One global do-not-email list shared by product announcements and outreach.
-- Program identifies where the request originated; it never narrows the block.
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email_normalized TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribed', 'bounced', 'complained', 'manual', 'replied')),
  source_program TEXT CHECK (source_program IN ('cold_outreach', 'user_announcements', 'institutional')),
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT email_suppressions_normalized CHECK (email_normalized = lower(btrim(email_normalized)))
);

ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_suppressions FROM anon, authenticated;

COMMENT ON TABLE public.email_suppressions IS
  'Global service-role-only do-not-email list. Every campaign must check it immediately before sending.';
