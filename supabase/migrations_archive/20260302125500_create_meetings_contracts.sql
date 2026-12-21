-- PR1: Meetings contracts foundation (schema only, no route wiring)
-- Adds tables for meeting sessions, transcript segments, summaries,
-- recommendations, and extracted action items.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'meeting_status') THEN
    CREATE TYPE meeting_status AS ENUM ('recording', 'processing', 'completed', 'failed', 'canceled');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'meeting_summary_style') THEN
    CREATE TYPE meeting_summary_style AS ENUM ('briefing', 'detailed', 'bullet');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'meeting_recommendation_type') THEN
    CREATE TYPE meeting_recommendation_type AS ENUM ('questions', 'search_queries', 'next_actions');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'meeting_action_status') THEN
    CREATE TYPE meeting_action_status AS ENUM ('open', 'in_progress', 'completed', 'canceled');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS meeting_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'calendar', 'api')),
  status meeting_status NOT NULL DEFAULT 'recording',

  participants JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags TEXT[] NOT NULL DEFAULT '{}',

  capture_audio BOOLEAN NOT NULL DEFAULT true,
  capture_screen BOOLEAN NOT NULL DEFAULT false,
  capture_system_audio BOOLEAN NOT NULL DEFAULT true,
  mic_device_id TEXT,

  consent_confirmed BOOLEAN NOT NULL DEFAULT false,
  consent_disclaimer_version TEXT,

  transcript_status TEXT NOT NULL DEFAULT 'pending' CHECK (transcript_status IN ('pending', 'processing', 'ready', 'failed')),
  summary_status TEXT NOT NULL DEFAULT 'pending' CHECK (summary_status IN ('pending', 'processing', 'ready', 'failed')),
  recommendations_status TEXT NOT NULL DEFAULT 'pending' CHECK (recommendations_status IN ('pending', 'processing', 'ready', 'failed')),

  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_meeting_sessions_user_started ON meeting_sessions (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_meeting_sessions_user_status ON meeting_sessions (user_id, status);

CREATE TABLE IF NOT EXISTS meeting_transcript_segments (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  meeting_id UUID NOT NULL REFERENCES meeting_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  segment_index INTEGER NOT NULL CHECK (segment_index >= 0),
  started_at_ms INTEGER,
  ended_at_ms INTEGER,
  speaker_label TEXT,
  text TEXT NOT NULL,
  language_code TEXT,
  confidence NUMERIC(5,4),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, segment_index)
);

CREATE INDEX IF NOT EXISTS idx_meeting_transcript_meeting_idx ON meeting_transcript_segments (meeting_id, segment_index);

CREATE TABLE IF NOT EXISTS meeting_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meeting_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  style meeting_summary_style NOT NULL DEFAULT 'briefing',
  headline TEXT,
  summary_markdown TEXT NOT NULL,

  decisions JSONB NOT NULL DEFAULT '[]'::jsonb,
  risks JSONB NOT NULL DEFAULT '[]'::jsonb,
  follow_up_email_draft TEXT,
  model TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (meeting_id)
);

CREATE INDEX IF NOT EXISTS idx_meeting_summaries_user_created ON meeting_summaries (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS meeting_recommendations (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  meeting_id UUID NOT NULL REFERENCES meeting_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  item_type meeting_recommendation_type NOT NULL,
  text TEXT NOT NULL,
  confidence NUMERIC(5,4),
  rank INTEGER NOT NULL DEFAULT 0,
  source_context JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meeting_recommendations_meeting_rank ON meeting_recommendations (meeting_id, rank);

CREATE TABLE IF NOT EXISTS meeting_action_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meeting_sessions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  owner_name TEXT,
  owner_email TEXT,
  task TEXT NOT NULL,
  due_at TIMESTAMPTZ,
  deliverable TEXT,
  status meeting_action_status NOT NULL DEFAULT 'open',
  confidence NUMERIC(5,4),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_meeting_action_items_meeting ON meeting_action_items (meeting_id, status);

ALTER TABLE meeting_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_transcript_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_action_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_meeting_sessions"
  ON meeting_sessions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users_own_meeting_transcript_segments"
  ON meeting_transcript_segments FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users_own_meeting_summaries"
  ON meeting_summaries FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users_own_meeting_recommendations"
  ON meeting_recommendations FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users_own_meeting_action_items"
  ON meeting_action_items FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION update_meeting_sessions_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION update_meeting_summaries_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION update_meeting_action_items_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meeting_sessions_updated_at ON meeting_sessions;
CREATE TRIGGER trg_meeting_sessions_updated_at
  BEFORE UPDATE ON meeting_sessions
  FOR EACH ROW
  EXECUTE FUNCTION update_meeting_sessions_updated_at();

DROP TRIGGER IF EXISTS trg_meeting_summaries_updated_at ON meeting_summaries;
CREATE TRIGGER trg_meeting_summaries_updated_at
  BEFORE UPDATE ON meeting_summaries
  FOR EACH ROW
  EXECUTE FUNCTION update_meeting_summaries_updated_at();

DROP TRIGGER IF EXISTS trg_meeting_action_items_updated_at ON meeting_action_items;
CREATE TRIGGER trg_meeting_action_items_updated_at
  BEFORE UPDATE ON meeting_action_items
  FOR EACH ROW
  EXECUTE FUNCTION update_meeting_action_items_updated_at();
