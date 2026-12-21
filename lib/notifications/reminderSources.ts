/** Providers whose events are mirrored into ScholarCal rather than created here. */
const SYNCED_EVENT_SOURCES = new Set([
  'google',
  'microsoft',
  'canvas',
  'caldav',
  'ical',
  'ical_subscription',
])

export function isSyncedReminderSource(source: unknown): boolean {
  return typeof source === 'string' && SYNCED_EVENT_SOURCES.has(source)
}
