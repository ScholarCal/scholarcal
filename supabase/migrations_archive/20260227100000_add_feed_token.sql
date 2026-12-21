-- Add feed_token to user_settings for iCal feed authentication
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS feed_token UUID DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS user_settings_feed_token_idx ON user_settings(feed_token);
