-- Make user_email nullable (legacy column, modern code uses user_id)
ALTER TABLE calendar_integrations
  ALTER COLUMN user_email DROP NOT NULL;

-- Add provider_metadata for Microsoft (tenant, display name, etc.)
ALTER TABLE calendar_integrations
  ADD COLUMN IF NOT EXISTS provider_metadata JSONB DEFAULT NULL;
