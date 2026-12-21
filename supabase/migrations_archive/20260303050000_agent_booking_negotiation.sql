-- PR3 Agent-to-agent booking negotiation foundation

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'agent_booking_negotiation_status') THEN
    CREATE TYPE agent_booking_negotiation_status AS ENUM (
      'proposed',
      'countered',
      'agreed',
      'finalizing',
      'finalized',
      'expired',
      'canceled',
      'failed'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'agent_booking_message_type') THEN
    CREATE TYPE agent_booking_message_type AS ENUM (
      'proposal',
      'counter',
      'accept',
      'reject',
      'cancel',
      'system'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_lock_status') THEN
    CREATE TYPE booking_lock_status AS ENUM ('active', 'released', 'expired', 'consumed');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_status') THEN
    CREATE TYPE booking_status AS ENUM ('scheduled', 'canceled', 'completed', 'no_show');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS agent_booking_negotiations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  host_agent_id TEXT NOT NULL,
  guest_agent_id TEXT NOT NULL,
  guest_endpoint TEXT,
  title TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 15 AND 480),
  timeframe_start TIMESTAMPTZ NOT NULL,
  timeframe_end TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL,
  constraints JSONB NOT NULL DEFAULT '{}'::jsonb,
  status agent_booking_negotiation_status NOT NULL DEFAULT 'proposed',
  agreed_candidate_id UUID,
  idempotency_key TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (timeframe_end > timeframe_start)
);

CREATE INDEX IF NOT EXISTS idx_agent_booking_negotiations_owner_status
  ON agent_booking_negotiations (owner_user_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_booking_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negotiation_id UUID NOT NULL REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE,
  proposed_by_agent_id TEXT NOT NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'rejected', 'expired')),
  rank INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_agent_booking_candidates_negotiation
  ON agent_booking_candidates (negotiation_id, rank, start_time);

CREATE TABLE IF NOT EXISTS agent_booking_messages (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  negotiation_id UUID NOT NULL REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE,
  message_type agent_booking_message_type NOT NULL,
  from_agent_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_booking_messages_negotiation
  ON agent_booking_messages (negotiation_id, created_at);

CREATE TABLE IF NOT EXISTS booking_locks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  negotiation_id UUID NOT NULL REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES agent_booking_candidates(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lock_status booking_lock_status NOT NULL DEFAULT 'active',
  lock_token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_booking_locks_owner_status
  ON booking_locks (owner_user_id, lock_status, expires_at);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  negotiation_id UUID REFERENCES agent_booking_negotiations(id) ON DELETE SET NULL,
  candidate_id UUID REFERENCES agent_booking_candidates(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL,
  host_agent_id TEXT NOT NULL,
  guest_agent_id TEXT NOT NULL,
  status booking_status NOT NULL DEFAULT 'scheduled',
  provider_event_id TEXT,
  meet_link TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_bookings_owner_time
  ON bookings (owner_user_id, start_time DESC);

CREATE TABLE IF NOT EXISTS booking_audit_events (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  negotiation_id UUID REFERENCES agent_booking_negotiations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_agent_id TEXT,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_booking_audit_events_negotiation
  ON booking_audit_events (negotiation_id, created_at DESC);

ALTER TABLE agent_booking_negotiations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_booking_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_booking_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_agent_booking_negotiations"
  ON agent_booking_negotiations FOR ALL
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

CREATE POLICY "users_own_agent_booking_candidates"
  ON agent_booking_candidates FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM agent_booking_negotiations n
      WHERE n.id = agent_booking_candidates.negotiation_id
        AND n.owner_user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM agent_booking_negotiations n
      WHERE n.id = agent_booking_candidates.negotiation_id
        AND n.owner_user_id = auth.uid()
    )
  );

CREATE POLICY "users_own_agent_booking_messages"
  ON agent_booking_messages FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM agent_booking_negotiations n
      WHERE n.id = agent_booking_messages.negotiation_id
        AND n.owner_user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM agent_booking_negotiations n
      WHERE n.id = agent_booking_messages.negotiation_id
        AND n.owner_user_id = auth.uid()
    )
  );

CREATE POLICY "users_own_booking_locks"
  ON booking_locks FOR ALL
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

CREATE POLICY "users_own_bookings"
  ON bookings FOR ALL
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

CREATE POLICY "users_read_own_booking_audit_events"
  ON booking_audit_events FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = booking_audit_events.booking_id
        AND b.owner_user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM agent_booking_negotiations n
      WHERE n.id = booking_audit_events.negotiation_id
        AND n.owner_user_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION update_agent_booking_negotiations_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agent_booking_negotiations_updated_at ON agent_booking_negotiations;
CREATE TRIGGER trg_agent_booking_negotiations_updated_at
  BEFORE UPDATE ON agent_booking_negotiations
  FOR EACH ROW
  EXECUTE FUNCTION update_agent_booking_negotiations_updated_at();

CREATE OR REPLACE FUNCTION update_booking_locks_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_booking_locks_updated_at ON booking_locks;
CREATE TRIGGER trg_booking_locks_updated_at
  BEFORE UPDATE ON booking_locks
  FOR EACH ROW
  EXECUTE FUNCTION update_booking_locks_updated_at();

CREATE OR REPLACE FUNCTION update_bookings_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bookings_updated_at ON bookings;
CREATE TRIGGER trg_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION update_bookings_updated_at();
