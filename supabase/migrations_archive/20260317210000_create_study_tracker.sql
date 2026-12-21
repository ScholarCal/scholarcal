-- Study Tracker tables
-- Courses/categories with weights (maps to Python study tracker categories dict)
CREATE TABLE study_courses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 0.2 CHECK (weight >= 0 AND weight <= 1),
  color TEXT DEFAULT '#6366f1',
  archived BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, name)
);

-- Individual study sessions (maps to per-category minute entries)
CREATE TABLE study_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES study_courses(id) ON DELETE CASCADE,
  duration_minutes REAL NOT NULL CHECK (duration_minutes > 0),
  notes TEXT,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source TEXT DEFAULT 'manual' CHECK (source IN ('manual', 'calendar_block', 'timer')),
  event_id UUID,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- RLS
ALTER TABLE study_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_courses" ON study_courses FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "own_sessions" ON study_sessions FOR ALL USING (auth.uid() = user_id);

-- Indexes
CREATE INDEX idx_study_sessions_user_course ON study_sessions(user_id, course_id, logged_at DESC);
CREATE INDEX idx_study_courses_user ON study_courses(user_id) WHERE archived = false;
