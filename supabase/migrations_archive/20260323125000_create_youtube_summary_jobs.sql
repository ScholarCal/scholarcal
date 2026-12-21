CREATE TABLE IF NOT EXISTS youtube_summary_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  playlist_url TEXT NOT NULL,
  playlist_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  total_items INTEGER NOT NULL DEFAULT 0,
  processed_items INTEGER NOT NULL DEFAULT 0,
  succeeded_items INTEGER NOT NULL DEFAULT 0,
  failed_items INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS youtube_summary_job_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES youtube_summary_jobs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  video_url TEXT NOT NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  meeting_id UUID REFERENCES meeting_sessions(id) ON DELETE SET NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(job_id, video_id)
);

CREATE INDEX IF NOT EXISTS idx_youtube_summary_jobs_user_created ON youtube_summary_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_youtube_summary_job_items_job_created ON youtube_summary_job_items(job_id, created_at ASC);

ALTER TABLE youtube_summary_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE youtube_summary_job_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS youtube_summary_jobs_own ON youtube_summary_jobs;
CREATE POLICY youtube_summary_jobs_own
  ON youtube_summary_jobs FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS youtube_summary_job_items_own ON youtube_summary_job_items;
CREATE POLICY youtube_summary_job_items_own
  ON youtube_summary_job_items FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
