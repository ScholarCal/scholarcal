-- DEV-047: device message rows accept chat target IDs alongside CLI runtimes.
ALTER TABLE public.device_messages
  DROP CONSTRAINT IF EXISTS device_messages_runtime_check,
  ADD CONSTRAINT device_messages_runtime_check
    CHECK (runtime IS NULL OR runtime COLLATE "C" ~ '^(claude-code|codex|openrouter|(ollama|local):[A-Za-z0-9][A-Za-z0-9._:/-]{0,127})$');
