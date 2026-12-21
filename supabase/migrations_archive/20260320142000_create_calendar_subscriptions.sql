-- Inbound iCal URL subscriptions (iCloud/Canvas/etc)

CREATE TABLE IF NOT EXISTS calendar_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  feed_url TEXT NOT NULL,
  provider_hint TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, feed_url)
);

CREATE INDEX IF NOT EXISTS idx_calendar_subscriptions_user_id ON calendar_subscriptions(user_id);

CREATE TABLE IF NOT EXISTS calendar_subscription_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES calendar_subscriptions(id) ON DELETE CASCADE,
  event_uid TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  user_event_id UUID NOT NULL REFERENCES user_events(id) ON DELETE CASCADE,
  is_stale BOOLEAN NOT NULL DEFAULT false,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(subscription_id, event_uid)
);

CREATE INDEX IF NOT EXISTS idx_calendar_subscription_events_subscription_id ON calendar_subscription_events(subscription_id);

ALTER TABLE calendar_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_subscription_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY calendar_subscriptions_user_policy
  ON calendar_subscriptions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY calendar_subscription_events_user_policy
  ON calendar_subscription_events
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION update_calendar_subscriptions_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_calendar_subscriptions_updated_at ON calendar_subscriptions;
CREATE TRIGGER trg_calendar_subscriptions_updated_at
  BEFORE UPDATE ON calendar_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION update_calendar_subscriptions_updated_at();

CREATE OR REPLACE FUNCTION update_calendar_subscription_events_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_calendar_subscription_events_updated_at ON calendar_subscription_events;
CREATE TRIGGER trg_calendar_subscription_events_updated_at
  BEFORE UPDATE ON calendar_subscription_events
  FOR EACH ROW
  EXECUTE FUNCTION update_calendar_subscription_events_updated_at();
