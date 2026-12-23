-- AST-079: the app writes these audit event types, but audit_events_event_type_check
-- only allowed the eight ingest/sync types, so each insert below was rejected and the API
-- answered "Audit write failed: ... audit_events_event_type_check" (for example on every
-- event moved to another calendar through PATCH /api/events). Keeps every existing value
-- and adds the ones the app writes. Idempotent.
ALTER TABLE public.audit_events DROP CONSTRAINT IF EXISTS audit_events_event_type_check;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_event_type_check CHECK ((event_type = ANY (ARRAY[
  'ingest'::text, 'merge'::text, 'propose'::text, 'confirm'::text, 'cancel'::text,
  'needs_review'::text, 'sync_start'::text, 'sync_end'::text,
  'review_accepted'::text, 'review_dismissed'::text,
  'EVENT_CREATED'::text, 'EVENT_METADATA_UPDATED'::text, 'EVENT_COMPLETED'::text,
  'EVENT_REOPENED'::text, 'EVENT_CANCELED'::text,
  'SCHEDULE_IMAGE_IMPORTED'::text, 'SCHEDULE_UPLOAD_DELETED'::text,
  'AUTOMATION_CREATED'::text, 'AUTOMATION_CREATED_FROM_NLP'::text, 'AUTOMATION_VALIDATED'::text,
  'AUTOMATION_ACTIVATED'::text, 'AUTOMATION_PRESET_IMPORTED'::text,
  'AUTOMATION_RUN_CREATED'::text, 'AUTOMATION_RUN_APPROVED'::text, 'AUTOMATION_RUN_REJECTED'::text,
  'AUTOMATION_STEP_EXECUTED'::text,
  'SCHEDULED_MESSAGE_CREATED'::text, 'SCHEDULED_MESSAGE_CANCELED'::text,
  'TASK_CREATED'::text, 'TASK_UPDATED'::text, 'TASK_COMPLETED'::text, 'TASK_EXPIRED'::text,
  'TASK_SOURCE_STALE'::text, 'TASK_BLOCK_SCHEDULED'::text, 'TASK_BLOCK_UNSCHEDULED'::text,
  'EMAIL_SENT'::text, 'OUTBOUND_FALLBACK'::text
])));
