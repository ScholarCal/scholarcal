-- SMS notifications foundation
-- 1) Add phone number to user_settings (E.164 expected by API validation)
-- 2) Allow sms as a notification_queue channel

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS phone_number TEXT;

ALTER TABLE public.notification_queue
  DROP CONSTRAINT IF EXISTS notification_queue_channel_check;

ALTER TABLE public.notification_queue
  ADD CONSTRAINT notification_queue_channel_check
  CHECK (channel IN ('in_app', 'email', 'push', 'sms'));
