/*
  # Add recurring events and SMS notifications support

  1. New Tables
    - `user_settings`
      - `id` (uuid, primary key)
      - `user_id` (uuid, foreign key to auth.users)
      - `phone_number` (text, for SMS notifications)
      - `sms_enabled` (boolean, default false)
      - `default_reminder_minutes` (integer, default 15)
      - `timezone` (text, default 'UTC')
      - `created_at` (timestamp)
      - `updated_at` (timestamp)
    
    - `event_reminders`
      - `id` (uuid, primary key)
      - `event_id` (uuid, foreign key to user_events)
      - `reminder_type` (text: 'email', 'sms', 'push')
      - `minutes_before` (integer)
      - `sent_at` (timestamp, nullable)
      - `created_at` (timestamp)

  2. Table Updates
    - Add recurring event fields to `user_events`
    - Add reminder settings to `user_events`

  3. Security
    - Enable RLS on new tables
    - Add policies for user access control
*/

-- Create user_settings table
CREATE TABLE IF NOT EXISTS user_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number text,
  sms_enabled boolean DEFAULT false,
  default_reminder_minutes integer DEFAULT 15,
  timezone text DEFAULT 'UTC',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(user_id)
);

-- Create event_reminders table
CREATE TABLE IF NOT EXISTS event_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES user_events(id) ON DELETE CASCADE,
  reminder_type text NOT NULL CHECK (reminder_type IN ('email', 'sms', 'push')),
  minutes_before integer NOT NULL DEFAULT 15,
  sent_at timestamptz,
  created_at timestamptz DEFAULT now()
);

-- Add recurring event fields to user_events if they don't exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_events' AND column_name = 'recurrence_rule'
  ) THEN
    ALTER TABLE user_events ADD COLUMN recurrence_rule text;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_events' AND column_name = 'parent_event_id'
  ) THEN
    ALTER TABLE user_events ADD COLUMN parent_event_id uuid REFERENCES user_events(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_events' AND column_name = 'is_recurring'
  ) THEN
    ALTER TABLE user_events ADD COLUMN is_recurring boolean DEFAULT false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_events' AND column_name = 'reminder_time'
  ) THEN
    ALTER TABLE user_events ADD COLUMN reminder_time timestamptz;
  END IF;
END $$;

-- Enable RLS
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_reminders ENABLE ROW LEVEL SECURITY;

-- Create policies for user_settings
CREATE POLICY "Users can view own settings"
  ON user_settings
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own settings"
  ON user_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own settings"
  ON user_settings
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id);

-- Create policies for event_reminders
CREATE POLICY "Users can view own event reminders"
  ON event_reminders
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_events 
      WHERE user_events.id = event_reminders.event_id 
      AND user_events.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert own event reminders"
  ON event_reminders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_events 
      WHERE user_events.id = event_reminders.event_id 
      AND user_events.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update own event reminders"
  ON event_reminders
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_events 
      WHERE user_events.id = event_reminders.event_id 
      AND user_events.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete own event reminders"
  ON event_reminders
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM user_events 
      WHERE user_events.id = event_reminders.event_id 
      AND user_events.user_id = auth.uid()
    )
  );

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS user_settings_user_id_idx ON user_settings(user_id);
CREATE INDEX IF NOT EXISTS event_reminders_event_id_idx ON event_reminders(event_id);
CREATE INDEX IF NOT EXISTS event_reminders_reminder_time_idx ON event_reminders(minutes_before);
CREATE INDEX IF NOT EXISTS user_events_recurrence_idx ON user_events(is_recurring, parent_event_id);