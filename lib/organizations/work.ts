/**
 * ORG-005: an event's work item (status, summary, result links) and the
 * hand-off it triggers. Marking a job `done` readies every review that waits
 * on it and sends each reviewer one "Ready for review" notice with the links.
 */

import {
  AssignmentError,
  formatEventTime,
  requireOrgEventContext,
  userTimezone,
  type OrgDb,
} from './assignmentsAccess'
import { queueOrgNotice, readyNoticeText, type WorkLink } from './assignmentsNotify'

export const WORK_STATUSES = ['scheduled', 'in_progress', 'done', 'failed'] as const
export type WorkStatus = typeof WORK_STATUSES[number]
export const MAX_WORK_LINKS = 20
export const MAX_WORK_SUMMARY = 4000
export const MAX_JOB_REF = 200

export type WorkItem = {
  event_id: string
  status: WorkStatus
  summary: string | null
  links: WorkLink[]
  job_ref: string | null
  updated_by: string | null
  completed_at: string | null
  created_at?: string
  updated_at?: string
}

export type WorkLinkInput = string | { url: string; label?: string | null }

export type SetWorkInput = {
  status: WorkStatus
  summary?: string | null
  links?: WorkLinkInput[]
  job_ref?: string | null
}

/**
 * http(s) only, no credentials in the URL, deduped by normalized href, at
 * most 20. Anything else is a 400 so an agent learns which link was wrong.
 */
export function normalizeWorkLinks(input: readonly WorkLinkInput[]): WorkLink[] {
  const seen = new Set<string>()
  const links: WorkLink[] = []
  for (const entry of input) {
    const raw = typeof entry === 'string' ? entry : entry?.url
    const label = typeof entry === 'string' ? null : entry?.label?.trim().slice(0, 200) || null
    let parsed: URL
    try {
      parsed = new URL(String(raw ?? '').trim())
    } catch {
      throw new AssignmentError(400, 'INVALID_LINK', `Not a valid URL: ${String(raw ?? '').slice(0, 200)}`)
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new AssignmentError(400, 'INVALID_LINK', 'Links must be http or https URLs')
    }
    if (parsed.username || parsed.password) {
      throw new AssignmentError(400, 'INVALID_LINK', 'Links must not contain credentials')
    }
    const href = parsed.href
    if (href.length > 2000) throw new AssignmentError(400, 'INVALID_LINK', 'Link is too long')
    if (seen.has(href)) continue
    seen.add(href)
    links.push(label ? { url: href, label } : { url: href })
  }
  if (links.length > MAX_WORK_LINKS) {
    throw new AssignmentError(400, 'TOO_MANY_LINKS', `At most ${MAX_WORK_LINKS} links`)
  }
  return links
}

function storedLinks(value: unknown): WorkLink[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (typeof entry === 'string') return [{ url: entry }]
    if (entry && typeof entry === 'object' && typeof (entry as WorkLink).url === 'string') {
      const link = entry as WorkLink
      return [link.label ? { url: link.url, label: link.label } : { url: link.url }]
    }
    return []
  })
}

export function toWorkItem(row: Record<string, any> | null | undefined): WorkItem | null {
  if (!row) return null
  return {
    event_id: row.event_id,
    status: row.status,
    summary: row.summary ?? null,
    links: storedLinks(row.links),
    job_ref: row.job_ref ?? null,
    updated_by: row.updated_by ?? null,
    completed_at: row.completed_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export async function readWorkItems(db: OrgDb, eventIds: readonly string[]): Promise<Map<string, WorkItem>> {
  const ids = [...new Set(eventIds.filter(Boolean))]
  if (ids.length === 0) return new Map()
  const { data, error } = await db.from('event_work_items').select('*').in('event_id', ids)
  if (error) throw new Error(error.message)
  return new Map(((data ?? []) as Record<string, any>[]).map((row) => [row.event_id, toWorkItem(row)!]))
}

export class EventWorkService {
  constructor(private readonly db: OrgDb, private readonly now: () => Date = () => new Date()) {}

  async get(userId: string, eventId: string): Promise<WorkItem | null> {
    await requireOrgEventContext(this.db, userId, eventId)
    return (await readWorkItems(this.db, [eventId])).get(eventId) ?? null
  }

  /**
   * Editors of the event's calendar (and the owner of a personal event) set
   * work status. The `done` transition readies dependent reviews on
   * organization events and notifies each reviewer exactly once.
   */
  async set(userId: string, eventId: string, input: SetWorkInput): Promise<{ work: WorkItem; readied: number; notified: number }> {
    if (!WORK_STATUSES.includes(input.status)) throw new AssignmentError(400, 'INVALID_STATUS', 'Unknown work status')
    if (input.summary && input.summary.length > MAX_WORK_SUMMARY) {
      throw new AssignmentError(400, 'SUMMARY_TOO_LONG', `Summary is limited to ${MAX_WORK_SUMMARY} characters`)
    }
    if (input.job_ref && input.job_ref.length > MAX_JOB_REF) {
      throw new AssignmentError(400, 'JOB_REF_TOO_LONG', `job_ref is limited to ${MAX_JOB_REF} characters`)
    }
    const links = input.links === undefined ? undefined : normalizeWorkLinks(input.links)

    const context = await requireOrgEventContext(this.db, userId, eventId)
    if (!context.canEdit) {
      throw new AssignmentError(403, 'WORK_FORBIDDEN', 'Only editors of this calendar can set work status')
    }

    const { data: existing, error: readError } = await this.db
      .from('event_work_items').select('*').eq('event_id', eventId).maybeSingle()
    if (readError) throw new Error(readError.message)

    const nowIso = this.now().toISOString()
    const previousStatus = (existing?.status as WorkStatus | undefined) ?? null
    const patch: Record<string, unknown> = {
      status: input.status,
      updated_by: userId,
      updated_at: nowIso,
      completed_at: input.status === 'done' ? (previousStatus === 'done' ? existing?.completed_at ?? nowIso : nowIso) : null,
    }
    if (input.summary !== undefined) patch.summary = input.summary?.trim() || null
    if (links !== undefined) patch.links = links
    if (input.job_ref !== undefined) patch.job_ref = input.job_ref?.trim() || null

    let row: Record<string, any> | null
    if (existing) {
      const { data, error } = await this.db
        .from('event_work_items').update(patch).eq('event_id', eventId).select('*')
      if (error) throw new Error(error.message)
      row = (data ?? [])[0] ?? null
    } else {
      const { data, error } = await this.db
        .from('event_work_items')
        .insert({ event_id: eventId, links: [], created_at: nowIso, ...patch })
        .select('*')
      if (error) throw new Error(error.message)
      row = (data ?? [])[0] ?? null
    }
    const work = toWorkItem(row)
    if (!work) throw new Error('Work status could not be saved')

    // Readying runs on every `done` call, not only the transition, so a call
    // that failed partway (the row already says done) is repaired by repeating
    // it. Only organization events can have dependents (ORG-004). The status
    // filter and the notice idempotency keys keep repeats from flipping or
    // notifying anyone twice.
    if (input.status !== 'done' || !context.organizationId) return { work, readied: 0, notified: 0 }
    const { readied, notified } = await this.readyDependents(context.event, work, nowIso)
    return { work, readied, notified }
  }

  private async readyDependents(job: { id: string; title: string | null }, work: WorkItem, nowIso: string) {
    const { data, error } = await this.db
      .from('event_assignments')
      .select('*')
      .eq('depends_on_event_id', job.id)
      .in('status', ['waiting', 'pending', 'ready'])
    if (error) throw new Error(error.message)
    // `ready` rows are included so a notice that failed on an earlier `done`
    // call is queued again; its idempotency key makes this a no-op otherwise.
    const waiting = (data ?? []) as Record<string, any>[]
    if (waiting.length === 0) return { readied: 0, notified: 0 }

    let readied = 0
    let notified = 0
    for (const assignment of waiting) {
      if (assignment.status === 'ready') {
        try {
          notified += await this.notifyReady(assignment, job, work)
        } catch (notifyError) {
          console.error('[organizations.work.ready.notify]', {
            assignmentId: assignment.id,
            error: notifyError instanceof Error ? notifyError.message : String(notifyError),
          })
        }
        continue
      }
      // Re-check the status in the write so two concurrent `done` calls
      // cannot both flip the same row.
      const { data: updated, error: updateError } = await this.db
        .from('event_assignments')
        .update({ status: 'ready', ready_at: nowIso, updated_at: nowIso })
        .eq('id', assignment.id)
        .in('status', ['waiting', 'pending'])
        .select('id')
      if (updateError) throw new Error(updateError.message)
      if ((updated ?? []).length > 0) readied += 1
      try {
        notified += await this.notifyReady(assignment, job, work)
      } catch (notifyError) {
        console.error('[organizations.work.ready.notify]', {
          assignmentId: assignment.id,
          error: notifyError instanceof Error ? notifyError.message : String(notifyError),
        })
      }
    }
    return { readied, notified }
  }

  private async notifyReady(assignment: Record<string, any>, job: { id: string; title: string | null }, work: WorkItem) {
    const { data: review } = await this.db
      .from('user_events').select('id,title,start_time,end_time').eq('id', assignment.event_id).maybeSingle()
    const timezone = await userTimezone(this.db, assignment.assignee_user_id)
    const jobTitle = job.title || 'Agent job'
    const text = readyNoticeText({
      jobTitle,
      summary: work.summary,
      links: work.links,
      reviewTitle: review?.title || jobTitle,
      when: review ? formatEventTime(review.start_time, review.end_time, timezone) : 'unscheduled',
    })
    return queueOrgNotice(this.db, {
      userId: assignment.assignee_user_id,
      entityType: 'event_work_item',
      entityId: job.id,
      title: text.title,
      body: text.body,
      payload: {
        kind: 'event_work_ready',
        event_id: assignment.event_id,
        work_event_id: job.id,
        assignment_id: assignment.id,
        organization_id: assignment.organization_id,
        links: work.links.map((link) => link.url),
      },
      idempotencyKey: `work-ready:${assignment.id}`,
      channels: ['in_app', 'push'],
    })
  }
}
