/**
 * lib/reminders/planner.ts
 *
 * Pure functions for deciding which reminder offsets should fire for an event.
 * No DB, no network — testable in isolation.
 *
 * Used by the Supabase edge function `send-sms-reminders` and by any future
 * server-side reminder delivery workers.
 *
 * Behaviour summary
 * -----------------
 * An offset fires when ALL of:
 *   1. |now − fire_at| ≤ toleranceMinutes / 2   (inside the polling window)
 *   2. The offset key is absent from reminded_at   (idempotent dedup)
 *   3. now is NOT inside the user's quiet-hours window   (suppress during sleep)
 *
 * Quiet hours that span midnight (e.g. 22:00 → 08:00) are handled correctly.
 * If a reminder falls inside a quiet window it is suppressed for that cron run;
 * it will be picked up on the first run after quiet hours end provided it is
 * still within the tolerance window. For long quiet windows + short tolerances
 * a reminder may be permanently missed — callers should warn users or use a
 * wider tolerance if desired.
 */

// ── Types ──────────────────────────────────────────────────────────────────────

export type ReminderOffset = { offset_minutes: number }

export type EventInput = {
  id: string
  title: string
  /** ISO 8601 datetime string */
  start_time: string
  /** Reminder offsets to apply */
  reminder_schedule: ReminderOffset[]
  /**
   * Map of offset_minutes (as string key) → ISO timestamp when reminder was sent.
   * e.g. { "1440": "2026-02-26T08:00:00Z" }
   */
  reminded_at: Record<string, string>
}

export type QuietHours = {
  enabled: boolean
  /** HH:MM 24-hour start of quiet window */
  start: string
  /** HH:MM 24-hour end of quiet window (may be next calendar day) */
  end: string
}

export type DueReminder = {
  event_id: string
  event_title: string
  offset_minutes: number
  /** The exact time this reminder was scheduled to fire */
  fire_at: Date
}

// ── isInQuietHours ─────────────────────────────────────────────────────────────

/**
 * Returns true if the given UTC moment falls inside the user's quiet-hours window.
 *
 * @param utcNow   The current UTC instant to test
 * @param config   QuietHours configuration
 * @param timezone IANA timezone string (e.g. "America/New_York")
 */
export function isInQuietHours(
  utcNow: Date,
  config: QuietHours,
  timezone: string,
): boolean {
  if (!config.enabled) return false

  // Resolve local HH:MM in the user's timezone
  const parts = new Intl.DateTimeFormat('en', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timezone,
  }).formatToParts(utcNow)

  const hStr = parts.find(p => p.type === 'hour')?.value ?? '00'
  const mStr = parts.find(p => p.type === 'minute')?.value ?? '00'
  const nowMinutes = parseInt(hStr, 10) * 60 + parseInt(mStr, 10)

  const [sh, sm] = config.start.split(':').map(Number)
  const [eh, em] = config.end.split(':').map(Number)
  const startMinutes = sh * 60 + sm
  const endMinutes   = eh * 60 + em

  if (startMinutes <= endMinutes) {
    // Same-day window: e.g. 02:00 → 06:00
    return nowMinutes >= startMinutes && nowMinutes < endMinutes
  } else {
    // Midnight-spanning window: e.g. 22:00 → 08:00
    return nowMinutes >= startMinutes || nowMinutes < endMinutes
  }
}

/**
 * Returns the first minute at which delivery is allowed again. Workers use
 * this to release a claimed job instead of repeatedly scanning/skipping it.
 * `null` means the supplied instant is already outside quiet hours.
 */
export function nextQuietHoursEnd(
  utcNow: Date,
  config: QuietHours,
  timezone: string,
): Date | null {
  if (!isInQuietHours(utcNow, config, timezone)) return null

  const minuteMs = 60_000
  let cursor = new Date(Math.floor(utcNow.getTime() / minuteMs) * minuteMs + minuteMs)
  for (let checked = 0; checked <= 24 * 60; checked += 1) {
    if (!isInQuietHours(cursor, config, timezone)) return cursor
    cursor = new Date(cursor.getTime() + minuteMs)
  }

  // Invalid/all-day policies must not create an unbounded worker loop.
  return new Date(utcNow.getTime() + 24 * 60 * minuteMs)
}

// ── computeDueReminders ────────────────────────────────────────────────────────

/**
 * Returns the reminder offsets that should fire right now for the given event.
 *
 * @param event             The event row (includes schedule + dedup map)
 * @param now               Current UTC instant (injectable for testing)
 * @param toleranceMinutes  Half-window size: accept offsets within ±(tolerance/2)
 * @param quietHours        Quiet-hours policy
 * @param timezone          IANA timezone for quiet-hours evaluation
 */
export function computeDueReminders(
  event: EventInput,
  now: Date,
  toleranceMinutes: number,
  quietHours: QuietHours,
  timezone: string,
): DueReminder[] {
  const startTime   = new Date(event.start_time)
  const halfWindowMs = (toleranceMinutes / 2) * 60 * 1000

  // Quiet-hours check is done at `now` (the moment the cron runs).
  // Since |now - fire_at| < halfWindow, now and fire_at are nearly identical.
  if (isInQuietHours(now, quietHours, timezone)) {
    return []
  }

  const due: DueReminder[] = []

  for (const { offset_minutes } of event.reminder_schedule) {
    // 1. Idempotency guard — skip if already sent
    if (event.reminded_at[String(offset_minutes)] != null) continue

    // 2. Timing window — fire_at must be within ±toleranceMinutes/2 of now
    const fire_at = new Date(startTime.getTime() - offset_minutes * 60 * 1000)
    const deltaMs = Math.abs(now.getTime() - fire_at.getTime())
    if (deltaMs > halfWindowMs) continue

    due.push({
      event_id:      event.id,
      event_title:   event.title,
      offset_minutes,
      fire_at,
    })
  }

  return due
}

// ── buildRemindedAtUpdate ──────────────────────────────────────────────────────

/**
 * Merges newly-sent reminders into an existing reminded_at map.
 * Returns the updated map ready to PATCH back to the DB.
 */
export function buildRemindedAtUpdate(
  existing: Record<string, string>,
  sent: DueReminder[],
  sentAt: Date,
): Record<string, string> {
  const updated = { ...existing }
  for (const r of sent) {
    updated[String(r.offset_minutes)] = sentAt.toISOString()
  }
  return updated
}
