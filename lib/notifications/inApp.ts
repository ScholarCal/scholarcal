export type InAppNotificationStatus = 'pending' | 'sent' | 'read' | 'failed' | 'canceled'

export type InAppNotification = {
  id: string
  title: string
  body: string
  status: InAppNotificationStatus
  scheduled_for: string
  sent_at?: string | null
  payload?: Record<string, unknown> | null
}

const URGENT_SEVERITIES = new Set(['urgent', 'critical', 'high', 'warning', 'destructive'])
const URGENT_KEYWORDS = ['urgent', 'warning', 'overdue', 'missed', 'conflict', 'failed', 'error', 'late']

export function countUnreadInAppNotifications(notifications: InAppNotification[]): number {
  return notifications.filter((notification) => notification.status === 'sent').length
}

export function getNotificationIndex(notifications: InAppNotification[]): Map<string, InAppNotification> {
  return new Map(notifications.map((notification) => [notification.id, notification]))
}

export function getFreshInAppNotifications(
  previousNotifications: Map<string, InAppNotification>,
  nextNotifications: InAppNotification[],
): InAppNotification[] {
  return nextNotifications.filter((notification) => {
    if (notification.status !== 'sent') return false

    const previous = previousNotifications.get(notification.id)
    return !previous || previous.status !== 'sent'
  })
}

export function getNotificationSoundVariant(notification: InAppNotification): 'default' | 'urgent' {
  const payloadSeverity = notification.payload?.severity
  if (typeof payloadSeverity === 'string' && URGENT_SEVERITIES.has(payloadSeverity.toLowerCase())) {
    return 'urgent'
  }

  const text = `${notification.title} ${notification.body}`.toLowerCase()
  return URGENT_KEYWORDS.some((keyword) => text.includes(keyword)) ? 'urgent' : 'default'
}

/**
 * Where an in-app notification opens on web: the event for event reminders,
 * otherwise a same-origin path from `payload.url` (e.g. a study nudge's
 * `/notes?study=due`, matching what the push service worker opens), otherwise
 * the dashboard inbox. Absolute and protocol-relative URLs are never followed.
 */
export function inAppNotificationHref(payload: Record<string, unknown> | null | undefined): string {
  if (typeof payload?.event_id === 'string') return `/dashboard?event=${encodeURIComponent(payload.event_id)}`
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  return isSameOriginPath(url) ? url : '/dashboard?notifications=1'
}

const PROBE_ORIGIN = 'https://scholarcal.invalid'

/**
 * A root-relative path that resolves to this origin. Rejects control
 * characters and whitespace (browsers strip tabs/newlines, so `/\n/evil` would
 * become `//evil`), backslashes, and protocol-relative `//host` forms, then
 * confirms by parsing against a probe origin.
 */
function isSameOriginPath(url: string): boolean {
  if (!url.startsWith('/') || url.startsWith('//')) return false
  if (/[\u0000-\u0020\u007f\\]/.test(url)) return false
  try {
    return new URL(url, PROBE_ORIGIN).origin === PROBE_ORIGIN
  } catch {
    return false
  }
}
