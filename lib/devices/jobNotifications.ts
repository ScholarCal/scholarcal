/**
 * DEV-041: the owner's phones hear when a job on one of their machines ends.
 *
 * A job (a device message, DEV-027..031) ends answered, failed or expired.
 * Each message gets ONE push row in notification_queue, keyed by the message:
 * at send time it is queued for the expiry ("didn't answer in time"); when the
 * machine answers or reports a failure, the same row is rewritten to say so and
 * moved to now. One row per message means one push per job, whatever retries
 * happen, and an answered job can never also announce that it expired.
 *
 * Delivery goes through the reminder dispatcher, which re-checks notify_push
 * and quiet hours and records every attempt in notification_delivery_attempts.
 */
import { replyText } from './replyText'
import type { PublicDeviceMessage } from './messages'

export const DEVICE_JOB_PUSH_KIND = 'device_job'
/** Longest push body. */
export const DEVICE_JOB_PUSH_BODY_MAX = 180
export type DeviceJobOutcome = 'answered' | 'failed' | 'expired'

const AGENT_LABEL: Record<string, string> = { codex: 'Codex', 'claude-code': 'Claude Code' }

function oneLine(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

/** The deep link a tap opens: the job's result in the app. */
export function deviceJobLink(id: string): string {
  return `scholarcal://agent-jobs/${id}`
}

export function deviceJobPush(message: Pick<PublicDeviceMessage, 'id' | 'thread_id' | 'to' | 'runtime' | 'body' | 'reply'>, outcome: DeviceJobOutcome): { title: string; body: string; data: Record<string, string> } {
  const agent = (message.runtime && AGENT_LABEL[message.runtime]) || 'Agent'
  const machine = cut(oneLine(message.to.name) || 'your computer', 40)
  const title = outcome === 'answered'
    ? `✅ ${agent} job on ${machine} finished`
    : outcome === 'failed'
      ? `⚠️ ${agent} job on ${machine} failed`
      : `⌛ ${agent} job on ${machine} timed out`
  const result = outcome === 'expired' ? 'No answer within 24 hours.' : replyText(message.reply ?? '', true)
  const body = cut(oneLine(result), DEVICE_JOB_PUSH_BODY_MAX)
  return {
    title,
    body: body || 'Open ScholarCal to see the result.',
    data: { kind: DEVICE_JOB_PUSH_KIND, device_message_id: message.id, thread_id: message.thread_id, status: outcome, deep_link: deviceJobLink(message.id) },
  }
}

/** One row per message: the key never mentions the outcome. */
export function deviceJobQueueKey(id: string): string {
  return `device-job:${id}:push`
}

export interface DeviceJobNotifier {
  /** A new job was queued: hold its "timed out" push for the expiry. */
  sent(userId: string, message: PublicDeviceMessage): Promise<void>
  /** The machine answered or failed: the push says so, now. */
  settled(userId: string, message: PublicDeviceMessage): Promise<void>
}

type QueueDb = { from(table: string): any }

export class QueueDeviceJobNotifier implements DeviceJobNotifier {
  constructor(private readonly db: QueueDb, private readonly now: () => Date = () => new Date()) {}

  private row(userId: string, message: PublicDeviceMessage, outcome: DeviceJobOutcome, at: string) {
    const push = deviceJobPush(message, outcome)
    return {
      user_id: userId,
      // No schema change: device jobs ride the agent-update entity type; the
      // payload kind tells them apart. Push only, so nothing lands in the inbox.
      entity_type: 'agent_message',
      entity_id: message.id,
      channel: 'push',
      title: push.title,
      body: push.body,
      payload: push.data,
      scheduled_for: at,
      next_attempt_at: at,
      status: 'pending',
      idempotency_key: deviceJobQueueKey(message.id),
    }
  }

  async sent(userId: string, message: PublicDeviceMessage) {
    const { error } = await this.db.from('notification_queue')
      .upsert(this.row(userId, message, 'expired', message.expires_at), { onConflict: 'idempotency_key', ignoreDuplicates: true })
    if (error) throw new Error(`device job push: ${error.message}`)
  }

  async settled(userId: string, message: PublicDeviceMessage) {
    const outcome: DeviceJobOutcome = message.status === 'failed' ? 'failed' : 'answered'
    const row = this.row(userId, message, outcome, this.now().toISOString())
    // The row queued at send time, still waiting for its expiry, becomes this push.
    const { error: updateError } = await this.db.from('notification_queue')
      .update({ title: row.title, body: row.body, payload: row.payload, scheduled_for: row.scheduled_for, next_attempt_at: row.next_attempt_at })
      .eq('idempotency_key', row.idempotency_key)
      .eq('user_id', userId)
      .eq('status', 'pending')
    if (updateError) throw new Error(`device job push: ${updateError.message}`)
    // Jobs sent before this existed have no row yet; an existing one is left alone.
    const { error } = await this.db.from('notification_queue')
      .upsert(row, { onConflict: 'idempotency_key', ignoreDuplicates: true })
    if (error) throw new Error(`device job push: ${error.message}`)
  }
}
