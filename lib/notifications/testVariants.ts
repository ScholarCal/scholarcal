/**
 * NTF-019: the notification types a user can send themselves from Settings, so
 * every kind of alert ScholarCal delivers can be seen on a real device.
 *
 * A registry, not a switch: adding a type is adding an entry. Each entry builds
 * the same payload shape the real sender uses for that kind, so the test goes
 * through the same presentation code (emoji, interruption level, countdown
 * category, channel). Sample payloads carry no event/task id, so tapping one
 * opens the app without looking for a record that does not exist.
 * Pure (no server imports): the mobile and web settings screens import it.
 */

export type TestVariantPayload = { title: string; body: string; data: Record<string, unknown> }

export type TestNotificationVariant = {
  id: string
  /** Shown in the picker. */
  label: string
  /** One line on what to look for on the device. */
  lookFor: string
  build(now: Date): TestVariantPayload
}

const minutes = (now: Date, count: number) => new Date(now.getTime() + count * 60_000).toISOString()

export const TEST_NOTIFICATION_VARIANTS: readonly TestNotificationVariant[] = [
  {
    id: 'basic',
    label: 'Basic test',
    lookFor: 'A plain alert that confirms delivery.',
    build: (now) => ({
      title: 'ScholarCal test notification',
      body: 'Notifications are working on this device.',
      data: { kind: 'test_notification', title: 'Test event', start_time: minutes(now, 5) },
    }),
  },
  {
    id: 'event_soon',
    label: 'Event starting soon',
    lookFor: 'Time Sensitive, a 📚 title, and a countdown when you press and hold it.',
    build: (now) => ({
      title: 'Reminder: Physics lecture',
      body: 'Physics lecture starts in 15 minutes.',
      data: { kind: 'event_reminder', title: 'Physics lecture', source_type: 'class', all_day: false, start_time: minutes(now, 15) },
    }),
  },
  {
    id: 'event_tomorrow',
    label: 'Event tomorrow',
    lookFor: 'A normal (not Time Sensitive) reminder with a 📝 title.',
    build: (now) => ({
      title: 'Reminder: Chemistry midterm',
      body: 'Chemistry midterm is tomorrow.',
      data: { kind: 'event_reminder', title: 'Chemistry midterm', source_type: 'exam', all_day: false, start_time: minutes(now, 24 * 60) },
    }),
  },
  {
    id: 'all_day',
    label: 'All-day event',
    lookFor: 'A reminder with no countdown, since the event has no start time.',
    build: (now) => ({
      title: "Reminder: Sam's birthday",
      body: "Sam's birthday is tomorrow.",
      data: { kind: 'event_reminder', title: "Sam's birthday", all_day: true, start_time: minutes(now, 24 * 60) },
    }),
  },
  {
    id: 'task_due',
    label: 'Task due',
    lookFor: 'A task reminder, grouped apart from event reminders.',
    build: () => ({
      title: 'Task due: Problem set 4',
      body: 'Problem set 4 is due today.',
      data: { kind: 'task_reminder', title: 'Problem set 4' },
    }),
  },
  {
    id: 'invitation',
    label: 'Meeting invitation',
    lookFor: 'An invitation alert in its own group.',
    build: () => ({
      title: 'New meeting invitation',
      body: 'Alex invited you to Study group, Friday at 3:00 PM.',
      data: { kind: 'calendar_invitation_received' },
    }),
  },
]

/** Sends every type in one request. */
export const ALL_TEST_VARIANTS = 'all'
export const DEFAULT_TEST_VARIANT = 'basic'

/** The variants a request asks for; null when the id is unknown. */
export function resolveTestVariants(id: unknown): readonly TestNotificationVariant[] | null {
  if (id === undefined || id === null || id === '') id = DEFAULT_TEST_VARIANT
  if (id === ALL_TEST_VARIANTS) return TEST_NOTIFICATION_VARIANTS
  const match = TEST_NOTIFICATION_VARIANTS.find((variant) => variant.id === id)
  return match ? [match] : null
}
