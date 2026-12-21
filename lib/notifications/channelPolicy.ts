/**
 * Which channels a given notification is allowed to use.
 *
 * This decision was previously spread across three places that disagreed:
 * `contactNotifications.ts` hardcoded `['in_app', 'push']` as its default,
 * `lib/a2a/inbound.ts` hardcoded `['push']`, and `reminderQueue.ts` read the
 * user's `notify_*` settings properly. The result was that an agent could
 * reach its owner only if that owner had the mobile app installed — the
 * failure behind "I sent Hanna a proposal and she never heard about it".
 *
 * One module now owns the rule, and it is a pure function so both the enqueue
 * path and any future surface can ask the same question and get the same
 * answer (SRP + a single source of truth).
 *
 * Adding a channel is adding a case here and a sender in the dispatch worker;
 * no caller changes (OCP).
 */

export type NotificationChannel = 'in_app' | 'push' | 'email' | 'sms'

/**
 * How urgently a notification wants to reach a human.
 *
 * - `ambient`  — useful to see, never worth interrupting for. In-app only.
 * - `notice`   — worth a push, not an email or text (e.g. a delegated task).
 * - `standard` — the user should find out today. In-app, push, and email.
 * - `reachable` — someone is waiting on a reply. Adds SMS, when consented.
 */
export type NotificationUrgency = 'ambient' | 'notice' | 'standard' | 'reachable'

export type ChannelPreferences = {
  notify_in_app?: boolean | null
  notify_push?: boolean | null
  notify_email?: boolean | null
  notify_sms?: boolean | null
}

const CHANNELS_BY_URGENCY: Record<NotificationUrgency, NotificationChannel[]> = {
  ambient: ['in_app'],
  notice: ['in_app', 'push'],
  standard: ['in_app', 'push', 'email'],
  reachable: ['in_app', 'push', 'email', 'sms'],
}

const PREFERENCE_KEYS: Record<NotificationChannel, keyof ChannelPreferences> = {
  in_app: 'notify_in_app',
  push: 'notify_push',
  email: 'notify_email',
  sms: 'notify_sms',
}

/**
 * In-app is never suppressed.
 *
 * It is a record in the app the user already opened, not an interruption, and
 * a notification with no surviving channel is a notification that silently
 * never happened — the exact failure this module exists to prevent. Every
 * other channel is strictly opt-in.
 */
const ALWAYS_ON: ReadonlySet<NotificationChannel> = new Set<NotificationChannel>(['in_app'])

export function resolveChannels(input: {
  urgency: NotificationUrgency
  preferences?: ChannelPreferences | null
  /**
   * Channels the caller can prove are deliverable right now — e.g. SMS only
   * when a verified, opted-in phone number exists. A channel absent from this
   * set is dropped even if the user enabled it, because queueing a job that
   * cannot be delivered just moves the failure later.
   */
  deliverable?: ReadonlySet<NotificationChannel> | null
  /** Hard cap, for callers that own their own delivery for some channels. */
  restrictTo?: readonly NotificationChannel[] | null
}): NotificationChannel[] {
  const candidates = CHANNELS_BY_URGENCY[input.urgency]
  const restrict = input.restrictTo ? new Set(input.restrictTo) : null

  return candidates.filter((channel) => {
    if (restrict && !restrict.has(channel)) return false
    if (input.deliverable && !input.deliverable.has(channel)) return false
    if (ALWAYS_ON.has(channel)) return true
    const enabled = input.preferences?.[PREFERENCE_KEYS[channel]]
    return enabled === true
  })
}

/**
 * Urgency for each agent/contact notification type.
 *
 * A meeting proposal is `reachable` because a human is waiting on the answer
 * and the negotiation expires. Availability exchanges never reach here at all
 * — they are machine traffic and are filtered before this point.
 */
export function urgencyForContactNotification(
  type:
    | 'contact_request_received'
    | 'contact_request_accepted'
    | 'calendar_invitation_received'
    | 'a2a_meeting_proposal'
    | 'a2a_scheduling_update'
    | 'a2a_skill_request',
): NotificationUrgency {
  switch (type) {
    // Owner-approved (NTF-013): every agent scheduling update — proposal,
    // accept, decline, counter, cancel — may reach the recipient by email or
    // SMS when they turned those on.
    case 'a2a_meeting_proposal':
    case 'a2a_scheduling_update':
    case 'calendar_invitation_received':
      return 'reachable'
    case 'contact_request_received':
      return 'standard'
    // A delegated task keeps the push it always had, but no email or text.
    case 'a2a_skill_request':
      return 'notice'
    case 'contact_request_accepted':
      return 'ambient'
  }
}
