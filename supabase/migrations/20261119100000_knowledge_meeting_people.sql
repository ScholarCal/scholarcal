-- Knowledge index: who a meeting involved (KNW-006).
--
-- Meeting summary and transcript chunks now carry the meeting's participants
-- and a "people" list (participants, action-item owners, names written in the
-- summary), and the meeting summary document includes its action items
-- (lib/knowledge/sources.ts). So the index must be refreshed when:
--   * an action item changes            -> its meeting's summary + transcript
--   * a meeting summary changes         -> its transcript too (people in the header)
--   * meeting_sessions.participants changes (added to the UPDATE guard)
--
-- Additive and idempotent: CREATE OR REPLACE for the shared trigger function
-- (same signature, every existing branch kept), DROP TRIGGER IF EXISTS before
-- each CREATE TRIGGER, and triggers only on tables that exist. No RPC
-- signature changes. After applying, re-run scripts/backfillKnowledge.ts so
-- existing meeting chunks pick up the new headers and metadata.
--
-- No GIN index on meeting_sessions.participants: nothing queries it by
-- containment (/ask matches names case-insensitively in the app over the
-- owner's meetings), so an index would only add write cost.

CREATE OR REPLACE FUNCTION public.knowledge_enqueue_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  r record;
  pass integer;
BEGIN
  FOR pass IN 1..2 LOOP
    IF pass = 1 THEN
      IF TG_OP = 'DELETE' THEN
        r := OLD;
      ELSE
        r := NEW;
      END IF;
    ELSE
      EXIT WHEN TG_OP <> 'UPDATE';
      r := OLD;
    END IF;
    BEGIN
      CASE TG_TABLE_NAME
        WHEN 'notes' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'note', r.id::text);
        WHEN 'user_events' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'calendar_event', r.id::text);
        WHEN 'meeting_summaries' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_summary', r.meeting_id::text);
          -- Transcript headers name the people found in the summary (KNW-006).
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_transcript', r.meeting_id::text);
          -- A meeting note is indexed minus its meeting summary (NoteSource).
          PERFORM public.knowledge_enqueue_source(n.user_id, 'note', n.id::text)
          FROM public.notes n
          WHERE n.user_id = r.user_id AND n.meeting_id = r.meeting_id;
        WHEN 'meeting_action_items' THEN
          -- Action items are part of the summary document and name people.
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_summary', r.meeting_id::text);
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_transcript', r.meeting_id::text);
        WHEN 'meeting_sessions' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_summary', r.id::text);
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_transcript', r.id::text);
        WHEN 'sent_emails' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'email', 'sent:' || r.id::text);
        WHEN 'inbox_messages' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'email', 'inbox:' || r.id::text);
        ELSE
          NULL;
      END CASE;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'knowledge index enqueue skipped for %: %', TG_TABLE_NAME, SQLERRM;
    END;
  END LOOP;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.knowledge_enqueue_row_change() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.meeting_sessions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_sessions_update ON public.meeting_sessions;
    CREATE TRIGGER knowledge_enqueue_meeting_sessions_update
      AFTER UPDATE ON public.meeting_sessions
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.title IS DISTINCT FROM NEW.title
        OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
        OR OLD.started_at IS DISTINCT FROM NEW.started_at
        OR OLD.participants IS DISTINCT FROM NEW.participants)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.meeting_action_items') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_action_items_insert ON public.meeting_action_items;
    CREATE TRIGGER knowledge_enqueue_meeting_action_items_insert
      AFTER INSERT OR DELETE ON public.meeting_action_items
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_action_items_update ON public.meeting_action_items;
    CREATE TRIGGER knowledge_enqueue_meeting_action_items_update
      AFTER UPDATE ON public.meeting_action_items
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
        OR OLD.owner_name IS DISTINCT FROM NEW.owner_name
        OR OLD.owner_email IS DISTINCT FROM NEW.owner_email
        OR OLD.task IS DISTINCT FROM NEW.task
        OR OLD.due_at IS DISTINCT FROM NEW.due_at
        OR OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;
END $$;
