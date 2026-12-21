-- Skip the work when a feed's contents have not changed.
--
-- Conditional requests were meant to do this, and the code sends them, but
-- Canvas returns an ETag and then ignores If-None-Match — it answers 200 with
-- the full body every time. Other providers honour it; the largest feed here
-- does not, so the 30-minute schedule would re-parse and re-upsert several
-- hundred events forty-eight times a day to discover nothing had changed.
--
-- Hashing the body catches what the ETag was supposed to: identical bytes mean
-- there is nothing to do. The conditional request stays, because when a
-- provider does honour it the saving is a whole download rather than a parse.

ALTER TABLE public.calendar_subscriptions
  ADD COLUMN IF NOT EXISTS content_hash TEXT;

COMMENT ON COLUMN public.calendar_subscriptions.content_hash IS
  'Hash of the last .ics body. Identical contents skip parsing and writing entirely.';
