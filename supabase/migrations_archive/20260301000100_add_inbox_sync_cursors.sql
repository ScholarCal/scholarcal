-- Add inbox sync cursor columns to calendar_integrations
ALTER TABLE calendar_integrations
  ADD COLUMN IF NOT EXISTS inbox_sync_cursor TEXT,
  ADD COLUMN IF NOT EXISTS last_inbox_sync_at TIMESTAMPTZ;
