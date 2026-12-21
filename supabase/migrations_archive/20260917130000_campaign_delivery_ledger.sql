-- The campaign mailer records individual delivery intent separately from the
-- general outreach ledger because these rows are existing ScholarCal accounts,
-- not cold leads. Every token is stored as a digest only.
CREATE TABLE IF NOT EXISTS public.campaign_email_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_key TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email_normalized TEXT NOT NULL,
  recipient_name TEXT,
  offer_id UUID NOT NULL REFERENCES public.campaign_offers(id) ON DELETE CASCADE,
  unsubscribe_token_hash TEXT NOT NULL UNIQUE CHECK (unsubscribe_token_hash ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'sending', 'sent', 'failed', 'uncertain', 'unsubscribed', 'skipped')),
  send_attempt_id UUID,
  send_started_at TIMESTAMPTZ,
  provider_message_id TEXT,
  sent_at TIMESTAMPTZ,
  unsubscribed_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT campaign_email_recipients_one_per_campaign UNIQUE (campaign_key, user_id),
  CONSTRAINT campaign_email_recipients_email_normalized CHECK (email_normalized = lower(btrim(email_normalized)))
);

CREATE INDEX IF NOT EXISTS campaign_email_recipients_send_idx
  ON public.campaign_email_recipients (campaign_key, status, created_at);

ALTER TABLE public.campaign_email_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campaign_email_recipients FROM anon, authenticated;

COMMENT ON TABLE public.campaign_email_recipients IS
  'Service-role-only delivery ledger for account announcements. A timed-out sending/uncertain row requires reconciliation, never a blind retry.';
