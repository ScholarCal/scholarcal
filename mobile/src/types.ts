export type TabId = 'calendar' | 'tasks' | 'notes' | 'assistant' | 'meetings' | 'contacts' | 'settings'
export type CalendarView = 'month' | 'week' | 'day'

export interface NoteDocument {
  type: 'doc'
  content?: Array<Record<string, unknown>>
}

export interface NoteSummary {
  id: string
  title: string
  course_name: string | null
  tags: string[]
  is_pinned: boolean
  archived: boolean
  version: number
  plain_text?: string | null
  excerpt?: string | null
  updated_at: string
  created_at: string
}

export interface Note extends NoteSummary {
  content_json: NoteDocument
  content_markdown?: string | null
}

export interface CalendarEvent {
  owned_user_event_id?: string | null
  id: string
  provider: 'canvas' | 'google' | 'microsoft' | 'local'
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string
  color: string | null
  source_type_label?: 'assignment' | 'event' | null
  course_name?: string | null
  conference_link?: string | null
  is_read_only?: boolean
  /** Set when the event belongs to a shared calendar rather than the owner. */
  shared_calendar_id?: string | null
}

export interface Task {
  id: string
  title: string
  notes: string | null
  due_at: string | null
  estimated_hours: number | null
  priority: 'low' | 'medium' | 'high'
  status: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled'
  completed_at?: string | null
}

export interface IntegrationConnection {
  provider: 'google' | 'microsoft' | 'canvas' | string
  status: 'active' | 'expired' | 'revoked' | null
  lastSyncAt: string | null
  email: string | null
}

export interface AssistantMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  pendingIntent?: Record<string, unknown>
  pendingCommandId?: string
  availabilityOverride?: boolean
  pendingWorkflowId?: string
  /** AST-019: the proposal clashes with the calendar; the card offers Schedule anyway. */
  scheduleAnyway?: boolean
  workflowStatus?: 'confirming' | 'running' | 'delayed'
  /** Times the assistant offered to pick from (AST-009). */
  timeOptions?: Array<{ label: string }>
}

export interface MeetingSummary {
  id: string
  title: string
  status: string
  started_at: string | null
  stopped_at: string | null
  summary_status: string | null
  recommendations_status: string | null
  transcript_status: string | null
}

/**
 * A row of `meeting_action_items`. The columns are `task` and `deliverable` —
 * there is no `description` or `title`, which is what this type claimed and
 * why every item rendered blank on the phone.
 */
export interface MeetingActionItem {
  id?: string | null
  task?: string | null
  deliverable?: string | null
  owner_name?: string | null
  due_at?: string | null
  status?: string | null
}

export interface MeetingDetail extends MeetingSummary {
  metadata?: { external_provider?: string } | null
  summary_markdown: string | null
  decisions: unknown[]
  risks: unknown[]
  action_items: MeetingActionItem[]
}

export interface DeepLinkTarget {
  push?: { title: string; body: string }
  proposal?: import('./lib/proposals').ProposalTap
  invitation?: import('../../lib/requests/notificationInvitation').InvitationTap
  assignedEvent?: boolean
  tab: TabId
  entityId?: string
  notice?: string
  /**
   * IOS-010 (Control Center / Shortcuts): what to do on arrival.
   * record = show the recording consent prompt (never starts on its own);
   * compose = open the assistant composer focused, prefilled with `text`;
   * agenda = today's day view.
   */
  action?: 'record' | 'compose' | 'agenda' | 'agent-job'
  text?: string
}

export interface ContactRequestView {
  id: string
  direction: 'incoming' | 'outgoing'
  peer: { name: string; email: string }
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
  created_at: string
  responded_at: string | null
}

export interface ContactConnectionView {
  id: string
  peer: { name: string; email: string }
  status: 'active' | 'revoked'
  agent_pairing: 'active' | 'revoked'
  created_at: string
  revoked_at: string | null
}

export interface CalendarInvitationView {
  id: string
  direction: 'incoming' | 'outgoing'
  peer: { name: string; email: string }
  kind: 'fixed' | 'flexible'
  status: 'pending' | 'accepted' | 'negotiation_pending' | 'declined' | 'cancelled'
  event: {
    title: string
    description: string | null
    location: string | null
    color: string | null
    start_time: string
    end_time: string
    all_day: boolean
    timezone: string
    duration_minutes: number
    timeframe_start: string | null
    timeframe_end: string | null
  }
  message: string | null
  negotiation: { id: string; reason: string; status: string } | null
  created_at: string
  responded_at: string | null
  cancelled_at: string | null
}

export interface AgentNotification {
  id: string
  type: 'meeting_proposal' | 'accept' | 'decline' | 'counter_proposal' | 'cancel' | 'availability_query' | 'availability_response' | 'skill_request' | 'agent_message'
  peer_name: string
  summary: string
  created_at: string
  status: 'pending' | 'processed'
  payload: Record<string, unknown>
}
