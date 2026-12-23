/**
 * Notification rows for organization assignments and work hand-offs.
 *
 * Assignment and "ready for review" notices go in-app and by push only;
 * move notices go in-app only. This module never queues email or SMS (D9,
 * Ethan's email rule). Every row carries `payload.event_id`, which the
 * in-app bell, the web push worker and the iOS push handler already open as
 * the event.
 */

import type { OrgDb } from './assignmentsAccess'

export type AssignmentChannel = 'in_app' | 'push'

export type OrgNotice = {
  userId: string
  entityType: 'event_assignment' | 'event_work_item'
  entityId: string
  title: string
  body: string
  payload: Record<string, unknown>
  /** Unique per notice; the channel is appended per row. */
  idempotencyKey: string
  channels: AssignmentChannel[]
}

const PUSH_BODY_LIMIT = 600
const IN_APP_BODY_LIMIT = 4800

function clip(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text
}

/** Only in_app and push may ever leave this module. */
export function allowedChannels(channels: readonly string[]): AssignmentChannel[] {
  return [...new Set(channels)].filter((channel): channel is AssignmentChannel => channel === 'in_app' || channel === 'push')
}

/**
 * Queue one row per channel. Upserts ignore duplicates on the idempotency
 * key, so repeating a call never notifies anybody twice.
 */
export async function queueOrgNotice(db: OrgDb, notice: OrgNotice): Promise<number> {
  const channels = allowedChannels(notice.channels)
  if (channels.length === 0) return 0
  const now = new Date().toISOString()
  const rows = channels.map((channel) => ({
    user_id: notice.userId,
    entity_type: notice.entityType,
    entity_id: notice.entityId,
    channel,
    title: clip(notice.title, 200),
    body: clip(notice.body, channel === 'push' ? PUSH_BODY_LIMIT : IN_APP_BODY_LIMIT),
    payload: notice.payload,
    scheduled_for: now,
    status: 'pending',
    idempotency_key: `${notice.idempotencyKey}:${channel}`,
  }))
  const { error } = await db.from('notification_queue').upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
  if (error) throw new Error(`Failed to queue notification: ${error.message}`)
  return rows.length
}

export type WorkLink = { url: string; label?: string }

export function linksText(links: readonly WorkLink[]): string {
  return links.map((link) => (link.label ? `${link.label}: ${link.url}` : link.url)).join('\n')
}

const ROLE_VERB: Record<string, string> = {
  reviewer: 'review',
  worker: 'work on',
  attendee: 'attend',
}

export function assignmentNoticeText(input: {
  assignerName: string
  eventTitle: string
  when: string
  role: string
  instructions: string | null
  readyLinks?: readonly WorkLink[] | null
  updated?: boolean
}) {
  const verb = ROLE_VERB[input.role] ?? 'review'
  const title = `${input.updated ? 'Updated assignment' : 'New assignment'}: ${input.eventTitle}`
  const lines = [
    `${input.assignerName} assigned you to ${verb} "${input.eventTitle}" · ${input.when}`,
  ]
  if (input.instructions) lines.push('', input.instructions)
  if (input.readyLinks && input.readyLinks.length > 0) lines.push('', 'Ready now:', linksText(input.readyLinks))
  return { title, body: lines.join('\n') }
}

export function readyNoticeText(input: {
  jobTitle: string
  summary: string | null
  links: readonly WorkLink[]
  reviewTitle: string
  when: string
}) {
  const lines = [`"${input.jobTitle}" is done. Your review "${input.reviewTitle}" is ready · ${input.when}`]
  if (input.summary) lines.push('', input.summary)
  if (input.links.length > 0) lines.push('', linksText(input.links))
  return { title: `Ready for review: ${input.jobTitle}`, body: lines.join('\n') }
}

export function moveNoticeText(input: { moverName: string; eventTitle: string; when: string }) {
  return {
    title: `${input.moverName} moved "${input.eventTitle}"`,
    body: `${input.moverName} moved "${input.eventTitle}" to ${input.when}.`,
  }
}
