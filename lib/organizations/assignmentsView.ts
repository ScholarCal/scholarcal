/**
 * Pure display helpers for assignments and work status (ORG-011). Shared by
 * the event detail panel and the "Assigned to me" list so labels and link
 * safety live in one tested place.
 */

export type ViewWorkLink = { url: string; label?: string }

export type ViewWork = {
  status: string
  summary: string | null
  links: ViewWorkLink[]
  job_ref?: string | null
} | null

export type ViewAssignment = {
  id: string
  role: string
  status: string
  instructions: string | null
  assignee_name: string
  assigned_by_name?: string | null
  depends_on_event_id?: string | null
  depends_on_work?: ViewWork
  mine?: boolean
}

export type EventAssignmentsPayload = {
  organization_id: string | null
  can_assign: boolean
  can_set_work?: boolean
  work: ViewWork
  assignments: ViewAssignment[]
  assignee_options?: { user_id: string; name: string; role: string }[]
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Assigned',
  waiting: 'Waiting on work',
  ready: 'Ready',
  in_progress: 'In progress',
  done: 'Done',
  declined: 'Declined',
}

const WORK_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  done: 'Done',
  failed: 'Failed',
}

const ROLE_LABELS: Record<string, string> = {
  reviewer: 'Reviewer',
  worker: 'Worker',
  attendee: 'Attendee',
}

export function assignmentStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

export function workStatusLabel(status: string): string {
  return WORK_LABELS[status] ?? status
}

export function assignmentRoleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

/** Tone for a status chip: ready/in progress stand out, finished ones recede. */
export function assignmentStatusTone(status: string): 'attention' | 'active' | 'muted' | 'neutral' {
  if (status === 'ready') return 'attention'
  if (status === 'in_progress') return 'active'
  if (status === 'done' || status === 'declined') return 'muted'
  return 'neutral'
}

/** Only http(s) links without credentials are ever rendered as anchors. */
export function safeWorkLinks(links: readonly ViewWorkLink[] | null | undefined): { href: string; text: string }[] {
  const out: { href: string; text: string }[] = []
  for (const link of links ?? []) {
    try {
      const url = new URL(link.url)
      if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) continue
      out.push({ href: url.href, text: link.label?.trim() || shortLinkText(url) })
    } catch {
      // Skip anything that is not a URL.
    }
  }
  return out
}

/** "github.com/o/r/pull/12" style text for a link without a label. */
export function shortLinkText(url: URL): string {
  const path = url.pathname.replace(/\/$/, '')
  const text = `${url.hostname.replace(/^www\./, '')}${path}`
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

/** The panel renders only for organization events or events that carry work status. */
export function shouldShowAssignmentsPanel(payload: EventAssignmentsPayload | null | undefined): boolean {
  if (!payload) return false
  return Boolean(payload.organization_id) || Boolean(payload.work) || payload.assignments.length > 0
}

/** Status changes the assignee may make from where they are now. */
export function assigneeNextStatuses(status: string): ('in_progress' | 'done' | 'declined')[] {
  if (status === 'done' || status === 'declined') return []
  if (status === 'in_progress') return ['done']
  return ['in_progress', 'done', 'declined']
}

const NEXT_LABELS: Record<string, string> = { in_progress: 'Start', done: 'Mark done', declined: 'Decline' }

export function assigneeActionLabel(status: 'in_progress' | 'done' | 'declined'): string {
  return NEXT_LABELS[status]
}

export type AssignedToMeItem = ViewAssignment & {
  event_id: string
  event: { id: string; title: string | null; start_time: string; end_time: string; all_day?: boolean }
}

/**
 * Rows for the compact "Assigned to me" list: open items only, in the order
 * the API returns (open and upcoming first), each opening its event.
 */
export function assignedToMeRows(items: readonly AssignedToMeItem[], limit = 5, timeZone?: string) {
  const open = items.filter((item) => item.status !== 'done' && item.status !== 'declined')
  return open.slice(0, limit).map((item) => {
    let when = ''
    try {
      when = new Intl.DateTimeFormat('en-US', {
        ...(timeZone ? { timeZone } : {}), month: 'short', day: 'numeric',
        ...(item.event.all_day ? {} : { hour: 'numeric', minute: '2-digit' }),
      }).format(new Date(item.event.start_time))
    } catch {
      when = ''
    }
    return {
      id: item.id,
      title: item.event.title || 'Untitled event',
      meta: [assignmentStatusLabel(item.status), when].filter(Boolean).join(' · '),
      href: `/dashboard?event=${encodeURIComponent(item.event_id)}`,
    }
  })
}
