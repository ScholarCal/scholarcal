-- Let calendar feeds resync on a schedule instead of only when somebody clicks.
--
-- Three subscriptions in production were last synced 167, 13 and 6 days ago.
-- There was no automatic path at all — every trigger is a user action — while
-- the connect card has been telling users their feed "will sync automatically"
-- since it was written.
--
-- `calendar_subscriptions` had nothing to schedule against: no next-run column,
-- no HTTP caching validators, no failure counter. Polling every feed every 30
-- minutes without those means re-downloading and re-parsing an unchanged
-- Canvas calendar 48 times a day, and hammering a feed that is returning 500s
-- just as hard as one that works.
--
-- `next_sync_at` defaults to now() so existing rows are due immediately on the
-- first scheduled run.

ALTER TABLE public.calendar_subscriptions
  -- When this feed is next eligible. The worker claims on this, so backoff is
  -- just a later timestamp rather than a separate state machine.
  ADD COLUMN IF NOT EXISTS next_sync_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Conditional-request validators. A feed that has not changed answers 304
  -- with no body, which costs a round trip instead of a parse.
  ADD COLUMN IF NOT EXISTS etag TEXT,
  ADD COLUMN IF NOT EXISTS last_modified TEXT,
  -- Drives exponential backoff. Reset to 0 on any success.
  ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0,
  -- Distinguishes "nothing changed" from "never ran" in the UI.
  ADD COLUMN IF NOT EXISTS last_unchanged_at TIMESTAMPTZ;

-- The claim query: enabled feeds that are due, oldest first.
CREATE INDEX IF NOT EXISTS idx_calendar_subscriptions_due
  ON public.calendar_subscriptions (next_sync_at)
  WHERE enabled = true;

COMMENT ON COLUMN public.calendar_subscriptions.next_sync_at IS
  'When this feed is next eligible for a scheduled sync. Pushed forward on success and further on repeated failure.';
COMMENT ON COLUMN public.calendar_subscriptions.consecutive_failures IS
  'Successive failed syncs. Drives backoff; reset to 0 on success.';
