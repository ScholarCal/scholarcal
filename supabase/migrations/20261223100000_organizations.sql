-- Organizations v1 (ORG-001, docs/spec/organizations.md).
--
-- Additive only: five new tables, four nullable columns, two helper
-- functions, read policies, and one widened CHECK on notification_queue.
-- All writes go through server code with the service role; RLS grants reads.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.note_shares, public.event_work_items,
--     public.event_assignments, public.organization_members CASCADE;
--   ALTER TABLE public.shared_calendars DROP COLUMN IF EXISTS organization_id;
--   ALTER TABLE public.notes DROP COLUMN IF EXISTS organization_id, DROP COLUMN IF EXISTS linked_event_id;
--   ALTER TABLE public.meeting_sessions DROP COLUMN IF EXISTS organization_id;
--   DROP TABLE IF EXISTS public.organizations CASCADE;
--   DROP FUNCTION IF EXISTS public.is_organization_member(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.can_read_note(uuid, uuid);
--   restore notification_queue_entity_type_check without 'organization',
--   'event_assignment' and 'event_work_item'.

CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS organizations_owner_idx ON public.organizations(owner_id);

CREATE TABLE IF NOT EXISTS public.organization_members (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  invited_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS organization_members_user_idx ON public.organization_members(user_id);

ALTER TABLE public.shared_calendars
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS shared_calendars_organization_idx
  ON public.shared_calendars(organization_id) WHERE organization_id IS NOT NULL;

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS notes_organization_idx
  ON public.notes(organization_id) WHERE organization_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notes_linked_event_idx
  ON public.notes(linked_event_id) WHERE linked_event_id IS NOT NULL;

ALTER TABLE public.meeting_sessions
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS meeting_sessions_organization_idx
  ON public.meeting_sessions(organization_id) WHERE organization_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.event_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.user_events(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  assignee_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  role text NOT NULL DEFAULT 'reviewer' CHECK (role IN ('reviewer', 'worker', 'attendee')),
  instructions text CHECK (instructions IS NULL OR char_length(instructions) <= 4000),
  depends_on_event_id uuid REFERENCES public.user_events(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'waiting', 'ready', 'in_progress', 'done', 'declined')),
  ready_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, assignee_user_id, role)
);
CREATE INDEX IF NOT EXISTS event_assignments_assignee_idx ON public.event_assignments(assignee_user_id, status);
CREATE INDEX IF NOT EXISTS event_assignments_depends_idx
  ON public.event_assignments(depends_on_event_id) WHERE depends_on_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_assignments_org_idx ON public.event_assignments(organization_id);

CREATE TABLE IF NOT EXISTS public.event_work_items (
  event_id uuid PRIMARY KEY REFERENCES public.user_events(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'in_progress', 'done', 'failed')),
  summary text CHECK (summary IS NULL OR char_length(summary) <= 4000),
  links jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(links) = 'array' AND jsonb_array_length(links) <= 20),
  job_ref text CHECK (job_ref IS NULL OR char_length(job_ref) <= 200),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.note_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.notes(id) ON DELETE CASCADE,
  shared_with_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission text NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'edit')),
  shared_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (note_id, shared_with_user_id)
);
CREATE INDEX IF NOT EXISTS note_shares_user_idx ON public.note_shares(shared_with_user_id);

-- Helpers (SECURITY DEFINER so policies do not recurse through RLS).
CREATE OR REPLACE FUNCTION public.is_organization_member(p_user_id uuid, p_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE organization_id = p_organization_id
      AND user_id = p_user_id
      AND accepted_at IS NOT NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_read_note(p_user_id uuid, p_note_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.notes n
    WHERE n.id = p_note_id
      AND n.deleted_at IS NULL
      AND (
        n.user_id = p_user_id
        OR EXISTS (SELECT 1 FROM public.note_shares s
                   WHERE s.note_id = n.id AND s.shared_with_user_id = p_user_id)
        OR (n.organization_id IS NOT NULL
            AND public.is_organization_member(p_user_id, n.organization_id))
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.is_organization_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_read_note(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_organization_member(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_read_note(uuid, uuid) TO authenticated, service_role;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_work_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_shares ENABLE ROW LEVEL SECURITY;

-- Reads only. No INSERT/UPDATE/DELETE policies: server code writes.
DROP POLICY IF EXISTS organizations_member_read ON public.organizations;
CREATE POLICY organizations_member_read ON public.organizations FOR SELECT TO authenticated
  USING (
    public.is_organization_member(auth.uid(), organizations.id)
    OR EXISTS (SELECT 1 FROM public.organization_members m
               WHERE m.organization_id = organizations.id AND m.user_id = auth.uid())
  );

DROP POLICY IF EXISTS organization_members_read ON public.organization_members;
CREATE POLICY organization_members_read ON public.organization_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_organization_member(auth.uid(), organization_id));

DROP POLICY IF EXISTS event_assignments_read ON public.event_assignments;
CREATE POLICY event_assignments_read ON public.event_assignments FOR SELECT TO authenticated
  USING (assignee_user_id = auth.uid() OR public.is_organization_member(auth.uid(), organization_id));

DROP POLICY IF EXISTS event_work_items_read ON public.event_work_items;
CREATE POLICY event_work_items_read ON public.event_work_items FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.user_events e
    WHERE e.id = event_work_items.event_id
      AND (e.user_id = auth.uid()
           OR (e.shared_calendar_id IS NOT NULL
               AND public.is_shared_calendar_member(auth.uid(), e.shared_calendar_id)))
  ));

DROP POLICY IF EXISTS note_shares_read ON public.note_shares;
CREATE POLICY note_shares_read ON public.note_shares FOR SELECT TO authenticated
  USING (
    shared_with_user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.notes n WHERE n.id = note_shares.note_id AND n.user_id = auth.uid())
  );

-- Shared and organization notes become readable to their audience.
DROP POLICY IF EXISTS notes_select_shared ON public.notes;
CREATE POLICY notes_select_shared ON public.notes FOR SELECT TO authenticated
  USING (user_id <> auth.uid() AND public.can_read_note(auth.uid(), id));

REVOKE ALL ON public.organizations, public.organization_members, public.event_assignments,
  public.event_work_items, public.note_shares FROM anon;
GRANT SELECT ON public.organizations, public.organization_members, public.event_assignments,
  public.event_work_items, public.note_shares TO authenticated;
GRANT ALL ON public.organizations, public.organization_members, public.event_assignments,
  public.event_work_items, public.note_shares TO service_role;

-- New notification entity types for invitations, assignments and work hand-offs.
ALTER TABLE public.notification_queue DROP CONSTRAINT IF EXISTS notification_queue_entity_type_check;
ALTER TABLE public.notification_queue ADD CONSTRAINT notification_queue_entity_type_check CHECK (
  entity_type = ANY (ARRAY[
    'event', 'task', 'booking', 'contact_request', 'contact_connection',
    'calendar_invitation', 'agent_message', 'study_card',
    'organization', 'event_assignment', 'event_work_item'
  ]::text[])
);
