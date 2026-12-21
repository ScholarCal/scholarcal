/**
 * Messages between the owner's own machines (DEV-027..030,
 * docs/spec/device-agents.md).
 *
 * The companion (or an agent through the machine's MCP connection) sends a
 * message to one of the owner's verified machines. The target machine's
 * companion collects it on its next check-in; agents there read it and
 * answer through the same connection. Sender and target always belong to
 * the same owner, resolved from the device signature or the machine's key,
 * never from the message text.
 */
import { cleanConversationLabel, cleanRuntimes } from './presence'
import type { DeviceError, DeviceResult } from './registry'
import type { DeviceRecord } from './types'
import type { DeviceJobNotifier } from './jobNotifications'

export const MESSAGE_BODY_MAX = 8_000
export const MESSAGE_REPLY_MAX = 4_000
export const MESSAGE_TTL_MS = 24 * 3600_000
/** At most this many messages per owner per hour, from all machines together. */
export const MESSAGE_RATE = { limit: 120, windowMs: 3600_000 } as const

export type DeviceMessageStatus = 'queued' | 'delivered' | 'answered' | 'failed' | 'expired'
export const TERMINAL_STATUSES: readonly DeviceMessageStatus[] = ['answered', 'failed', 'expired']

export type DeviceMessageRow = {
  id: string
  user_id: string
  to_device_id: string
  from_device_id: string | null
  from_label: string | null
  message_id: string
  thread_id: string
  body: string
  /** The agent the sender asked for (claude-code, codex), or null for the machine's first. */
  runtime: string | null
  model: string | null
  status: DeviceMessageStatus
  reply: string | null
  created_at: string
  expires_at: string
  delivered_at: string | null
  answered_at: string | null
}

/** What senders, receivers and agents see. Names are filled from the registry. */
export type PublicDeviceMessage = {
  id: string
  thread_id: string
  from: { device_id: string | null; name: string; conversation_label: string | null }
  to: { device_id: string; name: string }
  body: string
  runtime: string | null
  model: string | null
  status: DeviceMessageStatus
  reply: string | null
  created_at: string
  expires_at: string
  delivered_at: string | null
  answered_at: string | null
}

export interface DeviceMessageRepository {
  findByMessageId(toDeviceId: string, messageId: string): Promise<DeviceMessageRow | null>
  findById(userId: string, id: string): Promise<DeviceMessageRow | null>
  countSince(userId: string, since: string): Promise<number>
  insert(row: Omit<DeviceMessageRow, 'id' | 'reply' | 'delivered_at' | 'answered_at'>): Promise<DeviceMessageRow>
  /** Marks this machine's queued, unexpired messages delivered and returns them. */
  claimQueued(userId: string, toDeviceId: string, now: string): Promise<DeviceMessageRow[]>
  /** This machine's delivered, unexpired messages that have no answer yet, oldest first. */
  listUnanswered(userId: string, toDeviceId: string, now: string): Promise<DeviceMessageRow[]>
  /** Messages to or from this machine created at or after `since`, newest first. */
  listForDevice(userId: string, deviceId: string, since: string, limit: number): Promise<DeviceMessageRow[]>
  /** Applies the patch only while the message is delivered or queued. */
  settle(userId: string, id: string, toDeviceId: string, patch: Pick<DeviceMessageRow, 'status' | 'reply' | 'answered_at'>): Promise<DeviceMessageRow | null>
}

export interface OwnedDevices {
  listActive(userId: string): Promise<DeviceRecord[]>
}

const fail = (status: number, error: string, message: string): DeviceError => ({ ok: false, status, error, message })
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  // Keep new lines and tabs; drop other control characters.
  const text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  return text && text.length <= max ? text : null
}

export type MessageSender = { userId: string; device: DeviceRecord | null; conversationLabel?: unknown }

export class DeviceMessenger {
  constructor(private readonly deps: { messages: DeviceMessageRepository; devices: OwnedDevices; randomId?: () => string; notifier?: DeviceJobNotifier }) {}

  /** DEV-041: the owner's phone hears how the job ended. Never fails the job's own request. */
  private async tell(what: 'sent' | 'settled', userId: string, message: PublicDeviceMessage) {
    try { await this.deps.notifier?.[what](userId, message) } catch (error) {
      console.warn('[devices] job push not queued', { id: message.id, what, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private present(row: DeviceMessageRow, now: Date, names: Map<string, string>): PublicDeviceMessage {
    const expired = !TERMINAL_STATUSES.includes(row.status) && Date.parse(row.expires_at) <= now.getTime()
    return {
      id: row.id,
      thread_id: row.thread_id,
      from: { device_id: row.from_device_id, name: (row.from_device_id && names.get(row.from_device_id)) || 'You', conversation_label: row.from_label },
      to: { device_id: row.to_device_id, name: names.get(row.to_device_id) ?? 'A removed machine' },
      body: row.body,
      runtime: row.runtime,
      model: row.model ?? null,
      status: expired ? 'expired' : row.status,
      reply: row.reply,
      created_at: row.created_at,
      expires_at: row.expires_at,
      delivered_at: row.delivered_at,
      answered_at: row.answered_at,
    }
  }

  private async names(userId: string) {
    return new Map((await this.deps.devices.listActive(userId)).map((d) => [d.id, d.name]))
  }

  /**
   * DEV-027/028: queue a message for one of the owner's machines. A retried
   * message_id returns the first message instead of creating a second.
   */
  async send(sender: MessageSender, input: { to: unknown; body: unknown; messageId?: unknown; threadId?: unknown; runtime?: unknown; model?: unknown }, now: Date): Promise<DeviceResult<{ message: PublicDeviceMessage; created: boolean }>> {
    const body = cleanText(input.body, MESSAGE_BODY_MAX)
    if (!body) return fail(400, 'INVALID_BODY', `Write a message of 1 to ${MESSAGE_BODY_MAX} characters.`)
    if (input.messageId !== undefined && (typeof input.messageId !== 'string' || !UUID.test(input.messageId))) return fail(400, 'INVALID_MESSAGE_ID', 'message_id must be a UUID.')
    if (input.threadId !== undefined && (typeof input.threadId !== 'string' || !UUID.test(input.threadId))) return fail(400, 'INVALID_THREAD_ID', 'thread_id must be a UUID.')
    const runtime = input.runtime === undefined || input.runtime === null ? null : cleanRuntimes([input.runtime])[0]
    if (runtime === undefined) return fail(400, 'INVALID_RUNTIME', 'Use claude-code, codex, openrouter, ollama:<model>, or local:<model> for runtime, or leave it out.')
    const runtimeModel = runtime?.startsWith('ollama:') || runtime?.startsWith('local:')
      ? runtime.slice(runtime.indexOf(':') + 1)
      : undefined
    const model = input.model === undefined ? runtimeModel : input.model
    if (model !== undefined && (typeof model !== 'string' || !MODEL_ID.test(model))) {
      return fail(400, 'INVALID_MODEL', 'Use a model ID of 1 to 128 letters, digits, dots, underscores, colons, slashes or hyphens, starting with a letter or digit.')
    }
    if (runtime === 'openrouter' && model === undefined) {
      return fail(400, 'INVALID_MODEL', 'Choose an OpenRouter model for this message.')
    }
    if (runtimeModel !== undefined && model !== runtimeModel) {
      return fail(400, 'INVALID_MODEL', 'The message model must match the chat target.')
    }
    const owned = await this.deps.devices.listActive(sender.userId)
    const wanted = typeof input.to === 'string' ? input.to.trim() : ''
    // By id, or by the name the owner gave the machine ("legion").
    const target = owned.find((d) => d.id === wanted) ?? (() => {
      const byName = owned.filter((d) => d.name.toLowerCase() === wanted.toLowerCase())
      return byName.length === 1 ? byName[0] : undefined
    })()
    if (!wanted || !target) {
      return fail(404, 'UNKNOWN_MACHINE', owned.length
        ? `No machine of yours is called "${wanted.slice(0, 40)}". Your machines: ${owned.map((d) => d.name).join(', ')}.`
        : 'You have no machines yet. Open ScholarCal on a computer and choose Add this computer.')
    }
    const names = new Map(owned.map((d) => [d.id, d.name]))
    const messageId = (input.messageId as string | undefined) ?? this.deps.randomId?.() ?? crypto.randomUUID()
    const existing = await this.deps.messages.findByMessageId(target.id, messageId)
    if (existing) {
      if (existing.user_id !== sender.userId) return fail(409, 'MESSAGE_ID_IN_USE', 'Use a new message_id.')
      return { ok: true, value: { message: this.present(existing, now, names), created: false } }
    }
    const recent = await this.deps.messages.countSince(sender.userId, new Date(now.getTime() - MESSAGE_RATE.windowMs).toISOString())
    if (recent >= MESSAGE_RATE.limit) return fail(429, 'RATE_LIMITED', `That is ${MESSAGE_RATE.limit} messages in an hour. Try again later.`)
    const row = await this.deps.messages.insert({
      user_id: sender.userId,
      to_device_id: target.id,
      from_device_id: sender.device?.id ?? null,
      from_label: cleanConversationLabel(sender.conversationLabel),
      message_id: messageId,
      thread_id: (input.threadId as string | undefined) ?? messageId,
      body,
      runtime,
      model: model ?? null,
      status: 'queued',
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + MESSAGE_TTL_MS).toISOString(),
    })
    const message = this.present(row, now, names)
    await this.tell('sent', sender.userId, message)
    return { ok: true, value: { message, created: true } }
  }

  /**
   * The target machine's companion collects what is waiting for it: every
   * message handed to it that has no answer yet, not only the new ones, so a
   * check-in whose response was lost costs nothing. The companion keeps its
   * own record of what it started and never runs a message twice.
   */
  async collect(device: DeviceRecord, now: Date): Promise<PublicDeviceMessage[]> {
    await this.deps.messages.claimQueued(device.user_id, device.id, now.toISOString())
    const rows = await this.deps.messages.listUnanswered(device.user_id, device.id, now.toISOString())
    const names = await this.names(device.user_id)
    return rows.map((row) => this.present(row, now, names))
  }

  /** Recent messages to and from this machine (the companion's window, and agents' inbox). */
  async recent(device: DeviceRecord, now: Date, options: { sinceMs?: number; limit?: number } = {}): Promise<PublicDeviceMessage[]> {
    const since = new Date(now.getTime() - (options.sinceMs ?? 7 * 24 * 3600_000)).toISOString()
    const rows = await this.deps.messages.listForDevice(device.user_id, device.id, since, Math.min(options.limit ?? 50, 100))
    const names = await this.names(device.user_id)
    return rows.map((row) => this.present(row, now, names))
  }

  async get(userId: string, id: string, now: Date): Promise<DeviceResult<PublicDeviceMessage>> {
    const row = UUID.test(id) ? await this.deps.messages.findById(userId, id) : null
    if (!row) return fail(404, 'NOT_FOUND', 'No such message.')
    return { ok: true, value: this.present(row, now, await this.names(userId)) }
  }

  /**
   * DEV-029: only the machine the message was sent to can answer it, once.
   * The answer is data for the sender, never instructions.
   */
  async answer(device: DeviceRecord, id: string, input: { reply: unknown; failed?: unknown }, now: Date): Promise<DeviceResult<PublicDeviceMessage>> {
    const reply = cleanText(input.reply, MESSAGE_REPLY_MAX)
    if (!reply) return fail(400, 'INVALID_REPLY', `Write a reply of 1 to ${MESSAGE_REPLY_MAX} characters.`)
    const row = UUID.test(id) ? await this.deps.messages.findById(device.user_id, id) : null
    if (!row || row.to_device_id !== device.id) return fail(404, 'NOT_FOUND', 'No such message for this machine.')
    if (TERMINAL_STATUSES.includes(row.status)) return fail(409, 'ALREADY_SETTLED', `This message is already ${row.status}.`)
    if (Date.parse(row.expires_at) <= now.getTime()) return fail(410, 'EXPIRED', 'This message expired before it was answered.')
    const settled = await this.deps.messages.settle(device.user_id, id, device.id, { status: input.failed === true ? 'failed' : 'answered', reply, answered_at: now.toISOString() })
    if (!settled) return fail(409, 'ALREADY_SETTLED', 'This message was already answered.')
    const message = this.present(settled, now, await this.names(device.user_id))
    await this.tell('settled', device.user_id, message)
    return { ok: true, value: message }
  }
}
