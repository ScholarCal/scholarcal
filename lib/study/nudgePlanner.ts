/**
 * STD-004: decide whether a user gets a study nudge in this hourly sweep, and
 * what it says. Pure: the sweep supplies counts and the card to ask about.
 */
import { promptForCard, type Flashcard } from './flashcards'

export const DEFAULT_NUDGE_SLOTS = ['10:00', '19:00'] as const
export const MAX_NUDGE_SLOTS = 4
export const NUDGE_EXPIRY_HOURS = 6
export const SLOT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

export type StudyNudgePreferences = {
  enabled: boolean
  slots: string[]
}

export const DEFAULT_NUDGE_PREFERENCES: StudyNudgePreferences = {
  enabled: true,
  slots: [...DEFAULT_NUDGE_SLOTS],
}

export type StudyNudgeChannel = 'in_app' | 'push'

export type PlannedStudyNudge = {
  slot: string
  localDate: string
  title: string
  body: string
  payload: Record<string, string>
  idempotencyKey: (channel: StudyNudgeChannel) => string
  expiresAt: string
}

export const STUDY_WEB_URL = '/notes?study=due'
export const STUDY_DEEP_LINK = 'scholarcal://notes/study'

export const SLOT_WINDOW_MINUTES = 60

function slotMinutes(slot: string): number {
  const [hours, mins] = slot.split(':').map(Number)
  return hours * 60 + mins
}

/** Circular distance between two times of day, in minutes. */
function minutesApart(a: number, b: number): number {
  const diff = Math.abs(a - b) % 1440
  return Math.min(diff, 1440 - diff)
}

/**
 * True when every pair of slots is at least an hour apart (around midnight
 * too), so each slot's window gets its own hourly sweep and no two reminders
 * land in the same run.
 */
export function slotsAreSpaced(slots: string[]): boolean {
  const minutes = slots.map(slotMinutes)
  return minutes.every((a, i) => minutes.every((b, j) => i === j || minutesApart(a, b) >= SLOT_WINDOW_MINUTES))
}

/**
 * Valid, de-duplicated, sorted slots, keeping only slots at least an hour
 * from every slot already kept; defaults when nothing valid is given.
 */
export function normalizeSlots(slots: unknown): string[] {
  if (!Array.isArray(slots)) return [...DEFAULT_NUDGE_SLOTS]
  const kept: string[] = []
  for (const slot of [...new Set(slots.filter((value): value is string => typeof value === 'string' && SLOT_PATTERN.test(value)))].sort()) {
    if (kept.length >= MAX_NUDGE_SLOTS) break
    if (kept.every((other) => minutesApart(slotMinutes(other), slotMinutes(slot)) >= SLOT_WINDOW_MINUTES)) kept.push(slot)
  }
  return kept.length > 0 ? kept : [...DEFAULT_NUDGE_SLOTS]
}

function validTimezone(timezone: string | null | undefined): string {
  if (!timezone) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return timezone
  } catch {
    return 'UTC'
  }
}

/** Local calendar date and minutes past midnight of `now` in `timezone`. */
export function localClock(now: Date, timezone: string | null | undefined): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTimezone(timezone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

function previousDate(date: string): string {
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return day.toISOString().slice(0, 10)
}

/**
 * The slot whose hour-long window [slot, slot + 60 min) contains the local
 * time, with the local date the slot started on. A window may run past
 * midnight (23:30 is open until 00:30), in which case it belongs to the
 * previous day, so the idempotency key stays the same across midnight.
 */
export function activeSlot(slots: string[], clock: { date: string; minutes: number }): { slot: string; date: string } | null {
  for (const slot of slots) {
    const start = slotMinutes(slot)
    const elapsed = (clock.minutes - start + 1440) % 1440
    if (elapsed < SLOT_WINDOW_MINUTES) {
      return { slot, date: clock.minutes >= start ? clock.date : previousDate(clock.date) }
    }
  }
  return null
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`
}

export function planStudyNudge({
  userId,
  now,
  timezone,
  preferences,
  dueCount,
  newCount,
  card,
}: {
  userId: string
  now: Date
  timezone: string | null | undefined
  preferences: StudyNudgePreferences
  dueCount: number
  newCount: number
  card: Pick<Flashcard, 'key' | 'noteId' | 'noteTitle' | 'kind' | 'front'> | null
}): PlannedStudyNudge | null {
  if (!preferences.enabled || !card || dueCount + newCount <= 0) return null
  const active = activeSlot(normalizeSlots(preferences.slots), localClock(now, timezone))
  if (!active) return null

  const waiting = dueCount > 0 ? dueCount : Math.min(newCount, 10)
  const title = dueCount > 0
    ? `Recall check · ${dueCount} card${dueCount === 1 ? '' : 's'} due`
    : `Recall check · ${waiting} new card${waiting === 1 ? '' : 's'}`
  const more = waiting > 1 ? ` (+${waiting - 1} more)` : ''
  const body = `${clip(promptForCard(card), 160)}${more} · from ${clip(card.noteTitle, 60)}`
  const base = `study-nudge:${userId}:${active.date}:${active.slot}`

  return {
    slot: active.slot,
    localDate: active.date,
    title,
    body,
    payload: {
      kind: 'study_nudge',
      url: STUDY_WEB_URL,
      deep_link: STUDY_DEEP_LINK,
      note_id: card.noteId,
      card_key: card.key,
      due_count: String(dueCount),
      new_count: String(newCount),
    },
    idempotencyKey: (channel) => `${base}:${channel}`,
    expiresAt: new Date(now.getTime() + NUDGE_EXPIRY_HOURS * 3_600_000).toISOString(),
  }
}
