/**
 * ORG-004: assign accepted organization members to organization-calendar
 * events (reviewer / worker / attendee) with instructions, optionally waiting
 * on another event's work (D6). The assignee is told in-app and by push only.
 */

import { createHash } from 'node:crypto'
import {
  AssignmentError,
  displayName,
  formatEventTime,
  isAcceptedOrgMember,
  loadOrgEventContext,
  requireOrgEventContext,
  userTimezone,
  type OrgDb,
  type OrgEventContext,
} from './assignmentsAccess'
import { assignmentNoticeText, queueOrgNotice } from './assignmentsNotify'
import { readWorkItems, type WorkItem } from './work'

export const ASSIGNMENT_ROLES = ['reviewer', 'worker', 'attendee'] as const
export type AssignmentRole = typeof ASSIGNMENT_ROLES[number]
export const ASSIGNMENT_STATUSES = ['pending', 'waiting', 'ready', 'in_progress', 'done', 'declined'] as const
export type AssignmentStatus = typeof ASSIGNMENT_STATUSES[number]
/** Statuses an assignee may set on their own assignment. */
export const ASSIGNEE_SETTABLE_STATUSES = ['in_progress', 'done', 'declined'] as const
export type AssigneeSettableStatus = typeof ASSIGNEE_SETTABLE_STATUSES[number]
export const OPEN_ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = ['ready', 'in_progress', 'waiting', 'pending']
export const MAX_INSTRUCTIONS = 4000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type Assignment = {
  id: string
  event_id: string
  organization_id: string
  assignee_user_id: string
  assigned_by: string | null
  role: AssignmentRole
  instructions: string | null
  depends_on_event_id: string | null
  status: AssignmentStatus
  ready_at: string | null
  completed_at: string | null
  created_at?: string
  updated_at?: string
}

export type AssignmentView = Assignment & {
  assignee_name: string
  assigned_by_name: string | null
  /** Work item of the event this assignment waits on (links for the reviewer). */
  depends_on_work: WorkItem | null
  /** The caller is this assignment's assignee (may set its status). */
  mine: boolean
}

export type AssignInput = {
  assignee: string
  role?: AssignmentRole
  instructions?: string | null
  depends_on_event_id?: string | null
}

export type AssigneeOption = { user_id: string; name: string; role: string }

function instructionsHash(instructions: string | null) {
  return createHash('sha256').update(instructions ?? '').digest('hex').slice(0, 16)
}

async function resolveAssigneeUserId(db: OrgDb, callerId: string, assignee: string): Promise<string> {
  const value = assignee.trim()
  if (!value) throw new AssignmentError(400, 'ASSIGNEE_REQUIRED', 'assignee is required')
  if (UUID.test(value)) return value.toLowerCase()

  let email = value.includes('@') ? value : null
  if (!email) {
    // A saved contact name, matched like request_meeting_with_contact does.
    const { data, error } = await db
      .from('contacts')
      .select('id,name,email')
      .eq('user_id', callerId)
      .ilike('name', `%${value.replace(/[%_]/g, '')}%`)
      .limit(5)
    if (error) throw new Error(error.message)
    const matches = ((data ?? []) as { name: string; email: string | null }[]).filter((row) => row.email)
    const exact = matches.filter((row) => row.name.trim().toLowerCase() === value.toLowerCase())
    const pick = exact.length === 1 ? exact : matches
    if (pick.length === 0) throw new AssignmentError(404, 'ASSIGNEE_NOT_FOUND', `No saved contact with an email matches "${value}"`)
    if (pick.length > 1) {
      throw new AssignmentError(409, 'ASSIGNEE_AMBIGUOUS', `Several contacts match "${value}"; pass their email or user id`)
    }
    email = pick[0].email
  }

  const { data: userId, error } = await db.rpc('get_supabase_user_id_by_email', { p_email: String(email).trim().toLowerCase() })
  if (error) throw new Error(error.message)
  if (!userId) throw new AssignmentError(404, 'ASSIGNEE_NOT_FOUND', 'No ScholarCal account uses that email')
  return String(userId)
}

function requireOrgEditor(context: OrgEventContext): string {
  if (!context.organizationId) {
    throw new AssignmentError(400, 'EVENT_NOT_IN_ORGANIZATION', 'Only events on an organization calendar can be assigned')
  }
  if (!context.canEdit) {
    throw new AssignmentError(403, 'ASSIGN_FORBIDDEN', 'Only editors of this organization calendar can assign people')
  }
  return context.organizationId
}

export class EventAssignmentService {
  constructor(private readonly db: OrgDb, private readonly now: () => Date = () => new Date()) {}

  /**
   * Create or update the (event, assignee, role) assignment. Re-assigning only
   * re-notifies when the instructions changed.
   */
  async assign(callerId: string, eventId: string, input: AssignInput): Promise<{ assignment: Assignment; created: boolean; notified: boolean }> {
    const role: AssignmentRole = input.role ?? 'reviewer'
    if (!ASSIGNMENT_ROLES.includes(role)) throw new AssignmentError(400, 'INVALID_ROLE', 'role must be reviewer, worker or attendee')
    const instructions = input.instructions?.trim() || null
    if (instructions && instructions.length > MAX_INSTRUCTIONS) {
      throw new AssignmentError(400, 'INSTRUCTIONS_TOO_LONG', `Instructions are limited to ${MAX_INSTRUCTIONS} characters`)
    }

    const context = await requireOrgEventContext(this.db, callerId, eventId)
    const organizationId = requireOrgEditor(context)

    const assigneeId = await resolveAssigneeUserId(this.db, callerId, input.assignee)
    if (!(await isAcceptedOrgMember(this.db, organizationId, assigneeId))) {
      const { data: pending } = await this.db
        .from('organization_members').select('user_id')
        .eq('organization_id', organizationId).eq('user_id', assigneeId).is('accepted_at', null).maybeSingle()
      throw pending
        ? new AssignmentError(403, 'ASSIGNEE_INVITE_PENDING', 'That person has not accepted the organization invitation yet')
        : new AssignmentError(403, 'ASSIGNEE_NOT_MEMBER', 'Only accepted members of this organization can be assigned')
    }

    const dependsOn = input.depends_on_event_id ?? null
    let dependsWork: WorkItem | null = null
    if (dependsOn) {
      if (dependsOn === eventId) throw new AssignmentError(400, 'DEPENDS_ON_INVALID', 'An event cannot wait on itself')
      const dependsContext = await loadOrgEventContext(this.db, callerId, dependsOn)
      if (!dependsContext || dependsContext.organizationId !== organizationId) {
        throw new AssignmentError(400, 'DEPENDS_ON_INVALID', 'depends_on_event_id must be an event you can access in the same organization')
      }
      dependsWork = (await readWorkItems(this.db, [dependsOn])).get(dependsOn) ?? null
    }

    const nowIso = this.now().toISOString()
    const initial = dependsOn
      ? (dependsWork?.status === 'done' ? { status: 'ready' as const, ready_at: nowIso } : { status: 'waiting' as const, ready_at: null })
      : { status: 'pending' as const, ready_at: null }

    const { data: existing, error: readError } = await this.db
      .from('event_assignments').select('*')
      .eq('event_id', eventId).eq('assignee_user_id', assigneeId).eq('role', role).maybeSingle()
    if (readError) throw new Error(readError.message)

    let assignment: Assignment
    let created = false
    let instructionsChanged = true
    if (existing) {
      instructionsChanged = (existing.instructions ?? null) !== instructions
      const patch: Record<string, unknown> = { instructions, updated_at: nowIso }
      if (input.depends_on_event_id !== undefined && (existing.depends_on_event_id ?? null) !== dependsOn) {
        patch.depends_on_event_id = dependsOn
        // A new dependency re-derives readiness unless the assignee already started.
        if (['pending', 'waiting', 'ready'].includes(existing.status)) Object.assign(patch, initial)
      }
      const { data, error } = await this.db
        .from('event_assignments').update(patch).eq('id', existing.id).eq('event_id', eventId).select('*')
      if (error) throw new Error(error.message)
      assignment = (data ?? [])[0] as Assignment
    } else {
      const { data, error } = await this.db.from('event_assignments').insert({
        event_id: eventId,
        organization_id: organizationId,
        assignee_user_id: assigneeId,
        assigned_by: callerId,
        role,
        instructions,
        depends_on_event_id: dependsOn,
        status: initial.status,
        ready_at: initial.ready_at,
        created_at: nowIso,
        updated_at: nowIso,
      }).select('*')
      if (error?.code === '23505') {
        // A concurrent identical call won the insert; treat this one as a repeat.
        const { data: raced } = await this.db
          .from('event_assignments').select('*')
          .eq('event_id', eventId).eq('assignee_user_id', assigneeId).eq('role', role).maybeSingle()
        if (!raced) throw new Error(error.message)
        return { assignment: raced as Assignment, created: false, notified: false }
      }
      if (error) throw new Error(error.message)
      assignment = (data ?? [])[0] as Assignment
      created = true
    }
    if (!assignment) throw new Error('Assignment could not be saved')

    let notified = false
    // Assigning yourself needs no notice; a repeat with the same instructions neither.
    if (assigneeId !== callerId && (created || instructionsChanged)) {
      try {
        notified = (await this.notifyAssignee(assignment, context, callerId, !created, assignment.status === 'ready' ? dependsWork : null)) > 0
      } catch (notifyError) {
        console.error('[organizations.assign.notify]', {
          assignmentId: assignment.id,
          error: notifyError instanceof Error ? notifyError.message : String(notifyError),
        })
      }
    }
    return { assignment, created, notified }
  }

  private async notifyAssignee(
    assignment: Assignment,
    context: OrgEventContext,
    callerId: string,
    updated: boolean,
    readyWork: WorkItem | null,
  ) {
    const [assignerName, timezone] = await Promise.all([
      displayName(this.db, callerId),
      userTimezone(this.db, assignment.assignee_user_id),
    ])
    const eventTitle = context.event.title || 'an event'
    const text = assignmentNoticeText({
      assignerName,
      eventTitle,
      when: formatEventTime(context.event.start_time, context.event.end_time, timezone),
      role: assignment.role,
      instructions: assignment.instructions,
      readyLinks: readyWork?.links ?? null,
      updated,
    })
    return queueOrgNotice(this.db, {
      userId: assignment.assignee_user_id,
      entityType: 'event_assignment',
      entityId: assignment.id,
      title: text.title,
      body: text.body,
      payload: {
        kind: 'event_assignment',
        event_id: assignment.event_id,
        assignment_id: assignment.id,
        organization_id: assignment.organization_id,
        role: assignment.role,
        start_time: context.event.start_time,
      },
      idempotencyKey: `event-assignment:${assignment.id}:${instructionsHash(assignment.instructions)}`,
      channels: ['in_app', 'push'],
    })
  }

  /** Editors of the calendar remove an assignment. */
  async remove(callerId: string, eventId: string, assignmentId: string): Promise<void> {
    const context = await requireOrgEventContext(this.db, callerId, eventId)
    requireOrgEditor(context)
    const { data, error } = await this.db
      .from('event_assignments').delete().eq('id', assignmentId).eq('event_id', eventId).select('id')
    if (error) throw new Error(error.message)
    if (!(data ?? []).length) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found')
  }

  /** Assignments on one event, visible to calendar members and accepted organization members. */
  async listForEvent(callerId: string, eventId: string) {
    const context = await requireOrgEventContext(this.db, callerId, eventId)
    const { data, error } = await this.db
      .from('event_assignments').select('*').eq('event_id', eventId).order('created_at', { ascending: true })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Assignment[]
    const works = await readWorkItems(this.db, [eventId, ...rows.map((row) => row.depends_on_event_id ?? '')])
    const names = await this.names([...rows.map((row) => row.assignee_user_id), ...rows.map((row) => row.assigned_by ?? '')])
    const { id, title, start_time, end_time, all_day } = context.event
    return {
      event_id: eventId,
      // Assignees can preview the same facts as listMine, even when the
      // calendar is hidden. The owner-only event editor cannot load them.
      ...(rows.some(row => row.assignee_user_id === callerId) && {
        event: { id, title, start_time, end_time, all_day: Boolean(all_day) },
      }),
      organization_id: context.organizationId,
      can_assign: Boolean(context.organizationId && context.canEdit),
      can_set_work: context.canEdit,
      work: works.get(eventId) ?? null,
      assignments: rows.map((row) => this.view(row, names, works, callerId)),
    }
  }

  /** Accepted members of the event's organization, for the Assign picker. */
  async assigneeOptions(callerId: string, eventId: string): Promise<AssigneeOption[]> {
    const context = await requireOrgEventContext(this.db, callerId, eventId)
    const organizationId = requireOrgEditor(context)
    const { data, error } = await this.db
      .from('organization_members').select('user_id,role')
      .eq('organization_id', organizationId).not('accepted_at', 'is', null).limit(200)
    if (error) throw new Error(error.message)
    const members = (data ?? []) as { user_id: string; role: string }[]
    const names = await this.names(members.map((member) => member.user_id))
    return members
      .map((member) => ({ user_id: member.user_id, role: member.role, name: names.get(member.user_id) ?? 'Member' }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /** The caller's own assignments: open first, then upcoming, soonest first. */
  async listMine(callerId: string, options: { includeDone?: boolean; limit?: number } = {}) {
    let query = this.db.from('event_assignments').select('*').eq('assignee_user_id', callerId)
    if (!options.includeDone) query = query.in('status', [...OPEN_ASSIGNMENT_STATUSES])
    const { data, error } = await query.limit(500)
    if (error) throw new Error(error.message)
    let rows = (data ?? []) as Assignment[]
    if (rows.length === 0) return []

    // Assignments stay visible only while the caller is still an accepted member.
    const orgIds = [...new Set(rows.map((row) => row.organization_id))]
    const { data: memberships, error: memberError } = await this.db
      .from('organization_members').select('organization_id')
      .eq('user_id', callerId).in('organization_id', orgIds).not('accepted_at', 'is', null)
    if (memberError) throw new Error(memberError.message)
    const allowed = new Set(((memberships ?? []) as { organization_id: string }[]).map((row) => row.organization_id))
    rows = rows.filter((row) => allowed.has(row.organization_id))
    if (rows.length === 0) return []

    const { data: events, error: eventError } = await this.db
      .from('user_events').select('id,title,start_time,end_time,all_day,status,shared_calendar_id')
      .in('id', [...new Set(rows.map((row) => row.event_id))])
    if (eventError) throw new Error(eventError.message)
    const eventById = new Map(((events ?? []) as Record<string, any>[]).map((event) => [event.id, event]))
    const works = await readWorkItems(this.db, rows.map((row) => row.depends_on_event_id ?? ''))
    const names = await this.names(rows.map((row) => row.assigned_by ?? ''))
    const nowMs = this.now().getTime()

    const items = rows.flatMap((row) => {
      const event = eventById.get(row.event_id)
      if (!event || event.status === 'canceled') return []
      return [{
        ...this.view(row, names, works, callerId),
        assignee_name: 'You',
        event: { id: event.id, title: event.title, start_time: event.start_time, end_time: event.end_time, all_day: Boolean(event.all_day) },
      }]
    })
    const openRank = (status: AssignmentStatus) => (OPEN_ASSIGNMENT_STATUSES.includes(status) ? 0 : 1)
    items.sort((a, b) => {
      const open = openRank(a.status) - openRank(b.status)
      if (open) return open
      const aUpcoming = Date.parse(a.event.end_time) >= nowMs ? 0 : 1
      const bUpcoming = Date.parse(b.event.end_time) >= nowMs ? 0 : 1
      if (aUpcoming !== bUpcoming) return aUpcoming - bUpcoming
      const byStart = Date.parse(a.event.start_time) - Date.parse(b.event.start_time)
      return aUpcoming === 0 ? byStart : -byStart
    })
    return items.slice(0, Math.min(Math.max(options.limit ?? 100, 1), 200))
  }

  /** The assignee sets their own status (in_progress / done / declined). */
  async setMyStatus(callerId: string, assignmentId: string, status: AssigneeSettableStatus, fromInvitation = false): Promise<Assignment> {
    if (!ASSIGNEE_SETTABLE_STATUSES.includes(status)) {
      throw new AssignmentError(400, 'INVALID_STATUS', 'status must be in_progress, done or declined')
    }
    const nowIso = this.now().toISOString()
    let update = this.db
      .from('event_assignments')
      .update({ status, completed_at: status === 'done' ? nowIso : null, updated_at: nowIso })
      .eq('id', assignmentId)
      .eq('assignee_user_id', callerId)
    // A delayed alert must never reopen completed work or override a later answer.
    if (fromInvitation) update = update.in('status', ['pending', 'waiting', 'ready'])
    const { data, error } = await update.select('*')
    if (error) throw new Error(error.message)
    const row = (data ?? [])[0] as Assignment | undefined
    if (!row) throw new AssignmentError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found')
    return row
  }

  private view(row: Assignment, names: Map<string, string>, works: Map<string, WorkItem>, callerId: string): AssignmentView {
    return {
      ...row,
      assignee_name: names.get(row.assignee_user_id) ?? 'Member',
      assigned_by_name: row.assigned_by ? names.get(row.assigned_by) ?? null : null,
      depends_on_work: row.depends_on_event_id ? works.get(row.depends_on_event_id) ?? null : null,
      mine: row.assignee_user_id === callerId,
    }
  }

  private async names(userIds: string[]) {
    const unique = [...new Set(userIds.filter(Boolean))].slice(0, 200)
    const entries = await Promise.all(unique.map(async (id) => [id, await displayName(this.db, id, 'Member')] as const))
    return new Map(entries)
  }
}
