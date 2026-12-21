/*
  # Calendar Integrations Table

  1. New Tables
    - `calendar_integrations`
      - `id` (uuid, primary key)
      - `user_email` (text, user identifier)
      - `provider` (text, calendar provider: google, apple, canvas)
      - `grant_id` (text, Nylas grant ID for Apple)
      - `access_token` (text, encrypted access token)
      - `refresh_token` (text, encrypted refresh token)
      - `expires_at` (timestamp, token expiration)
      - `created_at` (timestamp)
      - `updated_at` (timestamp)

  2. Security
    - Enable RLS on `calendar_integrations` table
    - Add policy for users to manage their own integrations
*/

CREATE TABLE IF NOT EXISTS calendar_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_email text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google', 'apple', 'canvas')),
  grant_id text,
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE calendar_integrations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own calendar integrations"
  ON calendar_integrations
  FOR ALL
  TO authenticated
  USING (user_email = auth.jwt() ->> 'email');

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS calendar_integrations_user_email_idx 
  ON calendar_integrations (user_email);

CREATE INDEX IF NOT EXISTS calendar_integrations_provider_idx 
  ON calendar_integrations (provider);