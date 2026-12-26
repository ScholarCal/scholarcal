/**
 * Centralized notification projection for contacts, invitations, and
 * user-facing agent activity. Route clients never receive service-role
 * authority; this server-only helper owns the queue write.
 */

import { createAdminClient } from '@/lib/supabase/admin'
import {
  resolveChannels,
  urgencyForContactNotification,
  type ChannelPreferences,
  type NotificationChannel,
} from './channelPolicy'
import { canSendSms, type SmsConsentRow } from './smsConsent'

export type ContactNotificationType =
  | 'contact_request_received'
  | 'contact_request_accepted'
  | 'calendar_invitation_received'
  | 'a2a_meeting_proposal'
  | 'a2a_scheduling_update'
  | 'a2a_skill_request'

export type SocialNotificationEntityType =
  | 'contact_request'
  | 'contact_connection'
  | 'calendar_invitation'
  | 'agent_message'

type NotificationTarget = {
  userId: string
  entityId: string
}

export type ContactNotification = {
  type: ContactNotificationType
  target: NotificationTarget
  peerName: string
  /** Additional context — event title, response action, task title, etc. */
  detail?: string
  /** HTTPS action link included in email/SMS invitation delivery. */
  actionUrl?: string
  /**
   * Explicit channel override. Callers that already own delivery for a channel
   * pass a narrowed list; everything else should leave this unset and let
   * `channelPolicy` decide from the type's urgency and the user's settings.
   */
  channels?: NotificationChannel[]
  /**
   * Channels to drop AFTER the recipient's settings and consent have been
   * applied. Use this (not `channels`) when the caller already wrote one
   * channel itself: an explicit `channels` list bypasses the recipient's
   * opt-outs, `excludeChannels` cannot add a channel they turned off.
   */
  excludeChannels?: NotificationChannel[]
  source?: 'platform_agent' | 'external_a2a'
  /** Distinguish completed updates from counters that lack a usable time. */
  decision?: 'accept' | 'decline' | 'cancel' | 'counter'
  proposal?: {
    title?: string
    times: readonly { start: string; end: string }[]
  }
  /**
   * The recipient's notification settings and SMS consent. When supplied, the
   * channel set is resolved from them, so an owner without the mobile app
   * still hears from their own agent by email or SMS. Omitted means in-app
   * only — a safe floor rather than a silent drop.
   */
  recipient?: (ChannelPreferences & SmsConsentRow & { timezone?: string }) | null
}

type NotificationDatabase = {
  from(table: string): {
    upsert(
      rows: Array<Record<string, unknown>>,
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<{ error: { message: string } | null }>
    select?: (...args: any[]) => any
  }
}

/**
 * Per-recipient rolling budget for agent-to-agent updates that leave the app
 * (email and SMS). A negotiation that bounces counter-proposals, or a peer
 * agent that sends many proposals, must not flood someone's inbox or phone.
 * Over budget, the update still lands in-app and by push.
 */
export const AGENT_EXTERNAL_CHANNEL_BUDGET: Readonly<Record<'email' | 'sms', { limit: number; windowMinutes: number }>> = {
  email: { limit: 5, windowMinutes: 60 },
  sms: { limit: 3, windowMinutes: 60 },
}

/**
 * Drops email/SMS for agent updates when the recipient's budget is spent.
 * Fails closed: if the count cannot be read, external channels are dropped.
 */
async function applyAgentExternalBudget(
  db: NotificationDatabase,
  notification: ContactNotification,
  channels: NotificationChannel[],
): Promise<NotificationChannel[]> {
  if (socialEntityType(notification.type) !== 'agent_message') return channels
  const external = channels.filter((channel): channel is 'email' | 'sms' => channel === 'email' || channel === 'sms')
  if (external.length === 0) return channels
  const blocked = new Set<NotificationChannel>()
  for (const channel of external) {
    const budget = AGENT_EXTERNAL_CHANNEL_BUDGET[channel]
    const since = new Date(Date.now() - budget.windowMinutes * 60_000).toISOString()
    try {
      const table = db.from('notification_queue')
      if (typeof table.select !== 'function') throw new Error('count unavailable')
      const { count, error } = await table
        .select('id', { count: 'exact', head: true })
        .eq('user_id', notification.target.userId)
        .eq('entity_type', 'agent_message')
        .eq('channel', channel)
        .gte('created_at', since)
      if (error || typeof count !== 'number' || count >= budget.limit) blocked.add(channel)
    } catch {
      blocked.add(channel)
    }
  }
  return channels.filter((channel) => !blocked.has(channel))
}

function safeLabel(value: string, fallback: string, maxLength = 160): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return (normalized || fallback).slice(0, maxLength)
}

export function socialEntityType(type: ContactNotificationType): SocialNotificationEntityType {
  switch (type) {
    case 'contact_request_received':
      return 'contact_request'
    case 'contact_request_accepted':
      return 'contact_connection'
    case 'calendar_invitation_received':
      return 'calendar_invitation'
    default:
      return 'agent_message'
  }
}

/** IOS-023 NTF-024. Keep the displayed interval and the action selector together. */
function proposalRange(start: Date, end: Date, zone?: string): string {
  try {
    const timeZone = zone || 'UTC'
    const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' })
    const clock = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })
    const date = (d: Date) => day.format(d).replace(',', '')
    const label = timeZone === 'UTC' ? ' UTC' : ''
    if (date(start) !== date(end)) return `${date(start)}, ${clock.format(start)}–${date(end)}, ${clock.format(end)}${label}`
    const range = clock.formatRange(start, end).replace(/\s*–\s*/g, '–').replace(/\s/g, ' ')
    return `${date(start)}, ${range}${label}`
  } catch {
    if (zone === 'UTC') return `${start.toISOString()} – ${end.toISOString()}`
    return proposalRange(start, end, 'UTC')
  }
}

export function buildPushPayload(notification: ContactNotification): {
  title: string
  body: string
  data: Record<string, string>
} {
  const { type, target } = notification
  const peerName = safeLabel(notification.peerName, 'Someone')
  const detail = notification.detail ? safeLabel(notification.detail, '') : undefined
  const common = {
    kind: type,
    ...(notification.source ? { source: notification.source } : {}),
    ...(notification.decision ? { decision: notification.decision } : {}),
  }

  const counter = type === 'a2a_scheduling_update'
  if ((type === 'a2a_meeting_proposal' || counter) && notification.proposal) {
    const times = notification.proposal.times.filter(slot => typeof slot?.start === 'string'
      && typeof slot.end === 'string' && Date.parse(slot.end) > Date.parse(slot.start))
    const first = times[0]
    if (first) {
      const when = proposalRange(new Date(first.start), new Date(first.end), notification.recipient?.timezone)
      const more = times.length > 1 ? ` · or ${times.length - 1} more time${times.length === 2 ? '' : 's'}` : ''
      const title = safeLabel(notification.proposal.title || (counter ? '' : detail || ''), 'Meeting')
      return {
        title: `${counter ? 'New time' : 'Meeting proposal'} from ${peerName}`,
        body: `${when}${more}\n${title}\nHold or swipe down for Accept / Decline / Reschedule`,
        data: {
          ...common,
          agent_message_id: target.entityId,
          deep_link: `scholarcal://agent/messages/${target.entityId}`,
          proposal_start: first.start,
          proposal_end: first.end,
        },
      }
    }
  }

  switch (type) {
    case 'contact_request_received':
      return {
        title: 'New contact request',
        body: `${peerName} wants to connect`,
        data: {
          ...common,
          request_id: target.entityId,
          contact_request_id: target.entityId,
          deep_link: `scholarcal://contacts/${target.entityId}`,
        },
      }
    case 'contact_request_accepted':
      return {
        title: 'Contact request accepted',
        body: `${peerName} accepted your request`,
        data: {
          ...common,
          connection_id: target.entityId,
          deep_link: `scholarcal://contacts/${target.entityId}`,
        },
      }
    case 'calendar_invitation_received':
      return {
        title: 'Event invitation',
        body: `${peerName} invited you to ${detail || 'an event'}`,
        data: {
          ...common,
          invitation_id: target.entityId,
          deep_link: `scholarcal://invitations/${target.entityId}`,
          ...(notification.actionUrl ? { url: notification.actionUrl } : {}),
        },
      }
    case 'a2a_meeting_proposal':
      return {
        title: `Meeting proposal from ${peerName}`,
        body: `Proposed: ${detail || 'a meeting'}`,
        data: {
          ...common,
          agent_message_id: target.entityId,
          deep_link: `scholarcal://agent/messages/${target.entityId}`,
        },
      }
    case 'a2a_scheduling_update':
      return {
        title: 'Scheduling update',
        body: `${peerName} ${detail || 'responded to your proposal'}`,
        data: {
          ...common,
          agent_message_id: target.entityId,
          deep_link: `scholarcal://agent/messages/${target.entityId}`,
        },
      }
    case 'a2a_skill_request':
      return {
        title: `Agent update from ${peerName}`,
        body: detail || 'Your agent received a new request',
        data: {
          ...common,
          agent_message_id: target.entityId,
          deep_link: `scholarcal://agent/messages/${target.entityId}`,
        },
      }
  }
}

/**
 * Decide which channels this notification may use.
 *
 * An explicit `channels` list always wins — a caller that already wrote its own
 * in-app record passes `['push']` and means it. Otherwise the type's urgency
 * plus the recipient's settings decide, with in-app as the floor so an agent
 * update is never lost entirely.
 */
export function resolveNotificationChannels(
  notification: ContactNotification,
): NotificationChannel[] {
  const exclude = new Set(notification.excludeChannels ?? [])
  return resolveIncludedChannels(notification).filter((channel) => !exclude.has(channel))
}

function resolveIncludedChannels(
  notification: ContactNotification,
): NotificationChannel[] {
  if (notification.channels) return notification.channels
  // No settings supplied: keep the historical in-app + push default rather
  // than narrowing. Callers that have not been taught to pass `recipient` must
  // not silently lose the push they have always sent.
  if (!notification.recipient) return ['in_app', 'push']

  const deliverable = new Set<NotificationChannel>(['in_app', 'push', 'email'])
  if (canSendSms(notification.recipient)) deliverable.add('sms')

  return resolveChannels({
    urgency: urgencyForContactNotification(notification.type),
    preferences: notification.recipient,
    deliverable,
  })
}

/**
 * Enqueue idempotent delivery jobs. The optional database is a test/service
 * injection seam; normal route callers use the server-only admin client so
 * cross-user notification writes never depend on end-user RLS privileges.
 */
export async function enqueueContactNotification(
  notification: ContactNotification,
  database?: NotificationDatabase,
): Promise<void> {
  const db = database ?? createAdminClient() as unknown as NotificationDatabase
  const push = buildPushPayload(notification)
  const other = notification.proposal ? buildPushPayload({ ...notification, proposal: undefined }) : push
  const now = new Date().toISOString()
  const entityType = socialEntityType(notification.type)
  const channels = await applyAgentExternalBudget(
    db,
    notification,
    [...new Set(resolveNotificationChannels(notification))],
  )
  // Every channel was filtered out. Nothing to queue, and nothing to report as
  // an error — the user's own settings said not to contact them this way.
  if (channels.length === 0) return
  const idempotencyKey = `social-notify:${notification.type}:${notification.target.entityId}`

  const rows = channels.map((channel) => ({
    user_id: notification.target.userId,
    entity_type: entityType,
    entity_id: notification.target.entityId,
    channel,
    title: (channel === 'push' ? push : other).title,
    body: (channel === 'push' ? push : other).body,
    // The bell needs the same interval as the lock screen, without its
    // hold/swipe instructions. Keep email and SMS on the original projection.
    payload: (channel === 'push' || channel === 'in_app' ? push : other).data,
    scheduled_for: now,
    status: 'pending',
    idempotency_key: `${idempotencyKey}:${channel}`,
  }))

  const { error } = await db
    .from('notification_queue')
    .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })

  if (error) {
    throw new Error(`Failed to enqueue social notification: ${error.message}`)
  }
}
