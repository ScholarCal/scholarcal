-- DEV-044: an optional model for this message alone.
ALTER TABLE public.device_messages
  ADD COLUMN IF NOT EXISTS model text
  CHECK (model COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$');
