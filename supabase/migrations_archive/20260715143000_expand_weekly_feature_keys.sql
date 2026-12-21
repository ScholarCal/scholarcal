-- Enum additions must commit before the new values are referenced by tables,
-- policies, or functions in the following migration.
ALTER TYPE public.feature_key ADD VALUE IF NOT EXISTS 'notes_created';
ALTER TYPE public.feature_key ADD VALUE IF NOT EXISTS 'meetings_recorded';
ALTER TYPE public.feature_key ADD VALUE IF NOT EXISTS 'ai_scheduling';
