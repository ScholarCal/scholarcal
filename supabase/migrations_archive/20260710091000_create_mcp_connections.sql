CREATE TABLE IF NOT EXISTS public.mcp_connection_secrets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

ALTER TABLE public.mcp_connection_secrets ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.mcp_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  server_url TEXT NOT NULL,
  transport TEXT NOT NULL DEFAULT 'streamable_http'
    CHECK (transport IN ('streamable_http')),
  auth_type TEXT NOT NULL DEFAULT 'none'
    CHECK (auth_type IN ('none', 'bearer', 'oauth')),
  auth_secret_id UUID REFERENCES public.mcp_connection_secrets(id) ON DELETE SET NULL,
  allowed_tools TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'inactive'
    CHECK (status IN ('active', 'inactive', 'error')),
  last_connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_mcp_connections_user_created
  ON public.mcp_connections (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_connections_user_status
  ON public.mcp_connections (user_id, status);

ALTER TABLE public.mcp_connections ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mcp_connections'
      AND policyname = 'mcp_connections_select_own'
  ) THEN
    CREATE POLICY mcp_connections_select_own
      ON public.mcp_connections
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mcp_connections'
      AND policyname = 'mcp_connections_insert_own'
  ) THEN
    CREATE POLICY mcp_connections_insert_own
      ON public.mcp_connections
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mcp_connections'
      AND policyname = 'mcp_connections_update_own'
  ) THEN
    CREATE POLICY mcp_connections_update_own
      ON public.mcp_connections
      FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mcp_connections'
      AND policyname = 'mcp_connections_delete_own'
  ) THEN
    CREATE POLICY mcp_connections_delete_own
      ON public.mcp_connections
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;
