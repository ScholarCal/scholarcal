-- Associates an MCP connection with a declarative preset (tool mappings +
-- capability). NULL = custom connection with no provider hydration.

ALTER TABLE public.mcp_connections
  ADD COLUMN IF NOT EXISTS preset_id TEXT NULL
  CHECK (preset_id IS NULL OR preset_id IN ('google_calendar', 'gmail'));
