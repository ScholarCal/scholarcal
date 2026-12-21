-- Reconcile databases that applied the delivery ledger before the campaign
-- sender gained explicit in-flight and uncertain states.
ALTER TABLE IF EXISTS public.campaign_email_recipients
  ADD COLUMN IF NOT EXISTS send_attempt_id UUID,
  ADD COLUMN IF NOT EXISTS send_started_at TIMESTAMPTZ;

ALTER TABLE IF EXISTS public.campaign_email_recipients
  DROP CONSTRAINT IF EXISTS campaign_email_recipients_status_check;

ALTER TABLE IF EXISTS public.campaign_email_recipients
  ADD CONSTRAINT campaign_email_recipients_status_check
  CHECK (status IN ('prepared', 'sending', 'sent', 'failed', 'uncertain', 'unsubscribed', 'skipped'));

COMMENT ON TABLE public.campaign_email_recipients IS
  'Service-role-only delivery ledger for account announcements. A timed-out sending/uncertain row requires reconciliation, never a blind retry.';
