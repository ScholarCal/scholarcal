-- Audit table for all emails sent through SmartCalendar
CREATE TABLE IF NOT EXISTS sent_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id),
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  recipient_to TEXT[] NOT NULL DEFAULT '{}',
  recipient_cc TEXT[] DEFAULT '{}',
  recipient_bcc TEXT[] DEFAULT '{}',
  subject TEXT NOT NULL,
  body_preview TEXT,
  provider_message_id TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sent_emails_user_id ON sent_emails(user_id);

ALTER TABLE sent_emails ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own sent emails"
  ON sent_emails FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own sent emails"
  ON sent_emails FOR INSERT
  WITH CHECK (auth.uid() = user_id);
