ALTER TABLE notification_queue
  DROP CONSTRAINT IF EXISTS notification_queue_status_check;

ALTER TABLE notification_queue
  ADD CONSTRAINT notification_queue_status_check
  CHECK (status IN ('pending', 'sent', 'read', 'failed', 'canceled'));

DROP POLICY IF EXISTS "users_update_own_in_app_notification_queue" ON notification_queue;

CREATE POLICY "users_update_own_in_app_notification_queue"
  ON notification_queue
  FOR UPDATE
  USING (auth.uid() = user_id AND channel = 'in_app')
  WITH CHECK (auth.uid() = user_id AND channel = 'in_app');
