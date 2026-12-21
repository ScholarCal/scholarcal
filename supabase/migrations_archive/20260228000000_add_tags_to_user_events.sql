-- Add tags column to user_events (referenced by commitEvent and AI scheduling)
ALTER TABLE user_events
ADD COLUMN IF NOT EXISTS tags TEXT[] DEFAULT '{}';
