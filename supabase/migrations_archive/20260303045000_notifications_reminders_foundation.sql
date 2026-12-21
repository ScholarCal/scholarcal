-- PR1 Notifications & reminders foundation

CREATE TABLE IF NOT EXISTS notification_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web_push', 'mobile_push')),
  provider TEXT CHECK (provider IN ('webpush', 'fcm', 'onesignal')),
  endpoint TEXT NOT NULL,
  p256dh TEXT,
  auth TEXT,
  device_label TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_notification_subscriptions_user_enabled
  ON notification_subscriptions (user_id, enabled);

CREATE TABLE IF NOT EXISTS notification_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('event', 'task', 'booking')),
  entity_id UUID NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'push')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  scheduled_for TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'canceled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_queue_status_scheduled
  ON notification_queue (status, scheduled_for);

CREATE INDEX IF NOT EXISTS idx_notification_queue_user_status
  ON notification_queue (user_id, status);

CREATE TABLE IF NOT EXISTS notification_delivery_logs (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  queue_id UUID NOT NULL REFERENCES notification_queue(id) ON DELETE CASCADE,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_delivery_logs_queue
  ON notification_delivery_logs (queue_id, created_at DESC);

ALTER TABLE notification_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_delivery_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_notification_subscriptions"
  ON notification_subscriptions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users_read_own_notification_queue"
  ON notification_queue
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "users_read_own_notification_delivery_logs"
  ON notification_delivery_logs
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM notification_queue q
      WHERE q.id = notification_delivery_logs.queue_id
        AND q.user_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION update_notification_subscriptions_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notification_subscriptions_updated_at ON notification_subscriptions;
CREATE TRIGGER trg_notification_subscriptions_updated_at
  BEFORE UPDATE ON notification_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION update_notification_subscriptions_updated_at();

CREATE OR REPLACE FUNCTION update_notification_queue_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notification_queue_updated_at ON notification_queue;
CREATE TRIGGER trg_notification_queue_updated_at
  BEFORE UPDATE ON notification_queue
  FOR EACH ROW
  EXECUTE FUNCTION update_notification_queue_updated_at();
