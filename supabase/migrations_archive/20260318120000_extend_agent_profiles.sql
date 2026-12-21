-- Extend agent_profiles for external agent registration and discovery

DO $$
BEGIN
  -- Add agent_type column
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'agent_profiles' AND column_name = 'agent_type'
  ) THEN
    ALTER TABLE agent_profiles
      ADD COLUMN agent_type TEXT NOT NULL DEFAULT 'human_assistant'
        CHECK (agent_type IN ('human_assistant', 'external_agent'));
  END IF;

  -- Add webhook_url column
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'agent_profiles' AND column_name = 'webhook_url'
  ) THEN
    ALTER TABLE agent_profiles ADD COLUMN webhook_url TEXT;
  END IF;

  -- Add capabilities column
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'agent_profiles' AND column_name = 'capabilities'
  ) THEN
    ALTER TABLE agent_profiles ADD COLUMN capabilities TEXT[] DEFAULT '{}';
  END IF;

  -- Add public_profile column
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'agent_profiles' AND column_name = 'public_profile'
  ) THEN
    ALTER TABLE agent_profiles ADD COLUMN public_profile BOOLEAN NOT NULL DEFAULT false;
  END IF;
END
$$;
