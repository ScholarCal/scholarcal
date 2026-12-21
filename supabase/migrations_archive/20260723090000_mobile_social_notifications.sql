-- Mobile contacts/invitations/A2A notification queue support.
--
-- Entity types describe the durable record a deep link selects. Notification
-- event variants remain in payload.kind so queue policy and observability stay
-- stable as copy evolves.

ALTER TABLE public.notification_queue
  DROP CONSTRAINT IF EXISTS notification_queue_entity_type_check;

ALTER TABLE public.notification_queue
  ADD CONSTRAINT notification_queue_entity_type_check
  CHECK (entity_type IN (
    'event',
    'task',
    'booking',
    'contact_request',
    'contact_connection',
    'calendar_invitation',
    'agent_message'
  ));

ALTER TABLE public.a2a_inbound_requests
  ADD COLUMN IF NOT EXISTS viewed_at timestamptz;

DROP POLICY IF EXISTS a2a_inbound_requests_ack_own
  ON public.a2a_inbound_requests;
CREATE POLICY a2a_inbound_requests_ack_own
  ON public.a2a_inbound_requests
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

REVOKE UPDATE ON public.a2a_inbound_requests FROM PUBLIC, anon, authenticated;
GRANT UPDATE (viewed_at) ON public.a2a_inbound_requests TO authenticated;

CREATE INDEX IF NOT EXISTS a2a_inbound_mobile_feed_idx
  ON public.a2a_inbound_requests (user_id, created_at DESC)
  WHERE skill IN ('schedule_meeting', 'reschedule', 'cancel', 'delegate_task');
