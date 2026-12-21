/*
  # Migrate from events to user_events table

  1. Data Migration
    - Copy all existing data from `events` table to `user_events` table
    - Map `created_by` field to `user_id` field
    - Set default values for new columns

  2. Cleanup
    - The `events` table will remain for now but won't be used by the application
    - You can manually drop it later if desired: DROP TABLE events;

  3. Security
    - All RLS policies are already in place for `user_events` table
*/

-- Insert existing events data into user_events table
-- Fresh preview databases have no legacy events table to import.
DO $$
BEGIN
IF to_regclass('public.events') IS NOT NULL THEN
INSERT INTO user_events (
  user_id,
  title,
  description,
  start_time,
  end_time,
  status,
  created_at,
  updated_at,
  -- New columns with default values
  recurrence_rule,
  parent_event_id,
  is_recurring,
  location,
  reminder_time,
  color,
  all_day
)
SELECT 
  created_by as user_id,
  title,
  description,
  start_time,
  end_time,
  status,
  created_at,
  updated_at,
  -- Default values for new columns
  NULL as recurrence_rule,
  NULL as parent_event_id,
  false as is_recurring,
  NULL as location,
  NULL as reminder_time,
  '#3B82F6' as color,
  false as all_day
FROM events
WHERE NOT EXISTS (
  -- Avoid duplicates if migration has already been run
  SELECT 1 FROM user_events 
  WHERE user_events.user_id = events.created_by 
  AND user_events.title = events.title 
  AND user_events.start_time = events.start_time
);
END IF;
END $$;

-- Note: The events table is preserved for safety
-- You can manually drop it later with: DROP TABLE events;
