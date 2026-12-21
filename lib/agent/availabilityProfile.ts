/**
 * AvailabilityProfile — the durable object an agent reasons over.
 *
 * Before this existed, negotiation had nowhere to put what it knew. SlotEvaluator
 * holds opaque busy windows and throws away everything else, so every decision
 * about *where* a meeting should go had to be re-derived from a bare conflict
 * check. A model asked to help could see whether a slot collided, and nothing
 * about why one free slot is better than another.
 *
 * This assembles one owner's schedulable reality — busy windows, working hours,
 * buffer, per-day load, and the buffer-padded free windows that survive all of
 * it — and exposes exactly two projections:
 *
 *  - the rich object, for this owner's own rule and model layers, which run
 *    inside the owner's trust boundary;
 *  - `toModelContext()`, the only thing that may enter an LLM prompt, and
 *    `AvailabilityDataScope`'s view, the only thing that may cross to a peer.
 *
 * Neither projection can carry a title, attendee, or location: the profile is
 * built from redacted windows and never holds the raw events at all (AVL-004,
 * NEG-002). The privacy boundary is the constructor, not a later filter.
 */

import { findFreeWindows, type FreeWindow } from '@/lib/scheduling/freeWindows'
import {
  DEFAULT_SCHEDULING_PREFERENCES,
  type SchedulingPreferences,
} from '@/lib/scheduling/schedulingPreferences'
import type { BusyWindow, CandidateSlot } from './slotEvaluator'

/**
 * A busy window plus the one non-temporal bit the profile needs.
 *
 * All-day entries block conflict checks (a holiday is a real conflict, AVL-003)
 * but must not consume schedulable time, or a single birthday would erase a
 * whole day of free windows. Carrying the flag lets both consumers be right;
 * it is a boolean, so the projection stays as opaque as `{start, end}`.
 */
export type ProfileBusyWindow = BusyWindow & { allDay?: boolean }

type RawEventRow = {
  start_time?: string | null
  end_time?: string | null
  all_day?: boolean | null
}

/**
 * The privacy boundary for this module: rows in, opaque windows out. Mirrors
 * `toBusyWindows` in slotEvaluator.ts, preserving only the all-day flag.
 */
export function toProfileBusyWindows(rows: RawEventRow[]): ProfileBusyWindow[] {
  const windows: ProfileBusyWindow[] = []
  for (const row of rows) {
    if (!row?.start_time || !row?.end_time) continue
    const start = new Date(row.start_time)
    const end = new Date(row.end_time)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
    windows.push({
      start: start.toISOString(),
      end: end.toISOString(),
      ...(row.all_day ? { allDay: true } : {}),
    })
  }
  return windows
}

/** How much of a single local day is already committed. */
export type DayLoad = {
  /** Local calendar date, YYYY-MM-DD, in the profile's timezone. */
  day: string
  busyMinutes: number
  windowCount: number
}

/** Per-provider verification state, with no calendar identifiers (AVL-008). */
export type ProviderVerification = {
  provider: string
  state: 'verified' | 'failed' | 'not_connected'
  checkedAt: string
}

export type AvailabilityWindow = { start: string; end: string }

/**
 * The exact shape that may be serialized into a model prompt. Deliberately a
 * flat, boring record: if a field cannot be justified as "a time, a duration,
 * or a count", it does not belong here.
 */
export type AvailabilityModelContext = {
  timezone: string
  window: AvailabilityWindow
  generatedAt: string
  workingHours: { startHour: number; endHour: number }
  bufferMinutes: number
  maxDailyScheduledHours: number
  liveVerified: boolean
  busyMinutesByDay: Array<{ day: string; busyMinutes: number }>
  freeWindows: Array<{ start: string; end: string; minutes: number; display: string }>
}

export type AvailabilityProfileInput = {
  timezone: string
  window: AvailabilityWindow
  /** Already-redacted busy windows. Raw events never reach this constructor. */
  busy: ProfileBusyWindow[]
  preferences?: SchedulingPreferences
  liveVerified?: boolean
  providers?: ProviderVerification[]
  generatedAt?: string
}

function minutesBetween(startIso: string, endIso: string): number {
  return (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000
}

function localDay(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso))
  } catch {
    // An invalid IANA zone must not take the whole profile down; UTC day
    // grouping is wrong by at most a day boundary, whereas a throw here would
    // stop the owner's agent from proposing any time at all.
    return iso.slice(0, 10)
  }
}

function overlaps(slot: CandidateSlot, window: BusyWindow): boolean {
  return (
    new Date(slot.start).getTime() < new Date(window.end).getTime() &&
    new Date(slot.end).getTime() > new Date(window.start).getTime()
  )
}

/** Local wall-clock hour and minute in `timezone`. */
function localClock(iso: string, timezone: string): { hour: number; minute: number } {
  const at = new Date(iso)
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at)
    const hour = Number(parts.find((part) => part.type === 'hour')?.value)
    const minute = Number(parts.find((part) => part.type === 'minute')?.value)
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      // en-GB renders midnight as 24 in some ICU versions.
      return { hour: hour % 24, minute }
    }
  } catch {
    // Fall through to UTC.
  }
  return { hour: at.getUTCHours(), minute: at.getUTCMinutes() }
}

export class AvailabilityProfile {
  readonly timezone: string
  readonly window: AvailabilityWindow
  readonly preferences: SchedulingPreferences
  readonly liveVerified: boolean
  readonly providers: ProviderVerification[]
  readonly generatedAt: string

  private readonly busy: ProfileBusyWindow[]
  private readonly loadByDay: Map<string, DayLoad>
  private readonly free: FreeWindow[]

  constructor(input: AvailabilityProfileInput) {
    this.timezone = input.timezone || 'UTC'
    this.window = input.window
    this.preferences = input.preferences ?? DEFAULT_SCHEDULING_PREFERENCES
    this.liveVerified = input.liveVerified ?? false
    this.providers = input.providers ?? []
    this.generatedAt = input.generatedAt ?? new Date().toISOString()

    this.busy = input.busy
      .filter((entry) => Number.isFinite(new Date(entry.start).getTime()) && Number.isFinite(new Date(entry.end).getTime()))
      .map((entry) => ({ start: entry.start, end: entry.end, ...(entry.allDay ? { allDay: true } : {}) }))
      .sort((left, right) => left.start.localeCompare(right.start))

    // Day load measures committed *schedulable* time, so an all-day marker
    // does not report the owner as 24 hours busy and trip every daily cap.
    this.loadByDay = new Map()
    for (const entry of this.busy) {
      if (entry.allDay) continue
      const day = localDay(entry.start, this.timezone)
      const existing = this.loadByDay.get(day) ?? { day, busyMinutes: 0, windowCount: 0 }
      existing.busyMinutes += Math.max(0, minutesBetween(entry.start, entry.end))
      existing.windowCount += 1
      this.loadByDay.set(day, existing)
    }

    // The free windows are the profile's real product: buffer-padded and
    // working-hours-bounded, so a back-to-back or 3am proposal is not
    // expressible downstream rather than merely discouraged by a prompt.
    const windowStart = new Date(this.window.start)
    const daysAhead = Math.max(
      1,
      Math.ceil(
        (new Date(this.window.end).getTime() - windowStart.getTime()) / 86_400_000,
      ),
    )
    this.free = findFreeWindows(
      this.busy.map((entry) => ({
        start_time: entry.start,
        end_time: entry.end,
        all_day: entry.allDay ?? false,
      })),
      {
        timezone: this.timezone,
        now: windowStart,
        daysAhead,
        dayStartHour: this.preferences.dayStartHour,
        dayEndHour: this.preferences.dayEndHour,
        bufferMinutes: this.preferences.bufferMinutes,
      },
    )
  }

  /** Opaque busy windows. Exposed for auditing and the rule layer only. */
  busyWindows(): ProfileBusyWindow[] {
    return this.busy.map((entry) => ({ ...entry }))
  }

  /** Buffer-padded, working-hours-bounded windows with room to schedule. */
  freeWindows(): FreeWindow[] {
    return this.free.map((entry) => ({ ...entry }))
  }

  dayLoads(): DayLoad[] {
    return [...this.loadByDay.values()].sort((left, right) => left.day.localeCompare(right.day))
  }

  busyMinutesOn(day: string): number {
    return this.loadByDay.get(day)?.busyMinutes ?? 0
  }

  dayOf(iso: string): string {
    return localDay(iso, this.timezone)
  }

  hasConflict(slot: CandidateSlot): boolean {
    return this.busy.some((entry) => overlaps(slot, entry))
  }

  /**
   * True when the slot sits inside the owner's schedulable day. A slot that
   * ends exactly at the closing hour is inside it; one that ends a minute later
   * is not.
   */
  isWithinWorkingHours(slot: CandidateSlot): boolean {
    const start = localClock(slot.start, this.timezone)
    if (start.hour < this.preferences.dayStartHour) return false

    const end = localClock(slot.end, this.timezone)
    // A slot ending exactly on the closing hour is inside the day; one ending
    // any minutes past it is not.
    const effectiveEndHour = end.minute === 0 ? end.hour : end.hour + 1
    // An end that has wrapped past midnight is always outside the day.
    if (end.hour < start.hour) return false
    return effectiveEndHour <= this.preferences.dayEndHour
  }

  /** True when adding this slot would push the day past the owner's cap. */
  exceedsDailyCap(slot: CandidateSlot): boolean {
    const slotMinutes = Math.max(0, minutesBetween(slot.start, slot.end))
    const dayMinutes = this.busyMinutesOn(this.dayOf(slot.start))
    return dayMinutes + slotMinutes > this.preferences.maxDailyScheduledHours * 60
  }

  /**
   * True when the slot leaves less than the owner's buffer against an adjacent
   * commitment. Distinct from `hasConflict`: the slot is legal on a calendar
   * but leaves no breathing room, which is the complaint that produced the
   * buffer preference in the first place.
   */
  violatesBuffer(slot: CandidateSlot): boolean {
    const bufferMs = this.preferences.bufferMinutes * 60_000
    if (bufferMs <= 0) return false
    const padded = {
      start: new Date(new Date(slot.start).getTime() - bufferMs).toISOString(),
      end: new Date(new Date(slot.end).getTime() + bufferMs).toISOString(),
    }
    return this.busy.some((entry) => overlaps(padded, entry))
  }

  /**
   * The only projection allowed into a model prompt.
   *
   * Every field is a time, a duration, or a count. There is no path from an
   * event's title, location, or attendees to this object, because the profile
   * never held them.
   */
  toModelContext(): AvailabilityModelContext {
    return {
      timezone: this.timezone,
      window: { ...this.window },
      generatedAt: this.generatedAt,
      workingHours: {
        startHour: this.preferences.dayStartHour,
        endHour: this.preferences.dayEndHour,
      },
      bufferMinutes: this.preferences.bufferMinutes,
      maxDailyScheduledHours: this.preferences.maxDailyScheduledHours,
      liveVerified: this.liveVerified,
      busyMinutesByDay: this.dayLoads().map(({ day, busyMinutes }) => ({ day, busyMinutes })),
      freeWindows: this.free.map((entry) => ({ ...entry })),
    }
  }
}

// ── Sources ─────────────────────────────────────────────────────────────

export type AvailabilityLoad = {
  busy: ProfileBusyWindow[]
  liveVerified: boolean
  providers: ProviderVerification[]
}

/**
 * Where an owner's busy time comes from. Two implementations ship: the local
 * projection used to *suggest* times, and the live provider check required
 * before *finalizing* one (AVL-001). Keeping them behind one interface is what
 * lets the ranker layer stay identical in both phases.
 */
export interface AvailabilitySource {
  readonly kind: string
  load(window: AvailabilityWindow): Promise<AvailabilityLoad>
}

type MinimalDb = {
  from(table: string): any
}

const SCHEDULABLE_STATUSES = ['confirmed', 'scheduled', 'tentative', 'locked']

/**
 * Local projection over the user's own records.
 *
 * Two things the previous `buildEvaluatorForUser` got wrong and this does not:
 * it reads `external_events` as well as `user_events`, so an imported Google or
 * Outlook calendar actually blocks time; and it filters to schedulable statuses,
 * so a cancelled event stops masquerading as busy (AVL-003).
 *
 * Overlap is `start < windowEnd AND end > windowStart` — an event straddling
 * the window boundary is busy, and a `start >= windowStart` filter would miss
 * exactly the long meeting most worth avoiding.
 */
export class LocalEventsSource implements AvailabilitySource {
  readonly kind = 'local'

  constructor(
    private readonly db: MinimalDb,
    private readonly userId: string,
  ) {}

  async load(window: AvailabilityWindow): Promise<AvailabilityLoad> {
    const [ownEvents, externalEvents] = await Promise.all([
      this.db
        .from('user_events')
        .select('start_time, end_time, all_day')
        .eq('user_id', this.userId)
        .in('status', SCHEDULABLE_STATUSES)
        .lt('start_time', window.end)
        .gt('end_time', window.start),
      this.db
        .from('external_events')
        .select('start_time, end_time, all_day')
        .eq('user_id', this.userId)
        .lt('start_time', window.end)
        .gt('end_time', window.start),
    ])

    if (ownEvents?.error) throw new Error(ownEvents.error.message)
    // An unavailable external mirror must not fail the whole projection —
    // proposing from own events alone is degraded but usable, and the caller
    // still finalizes against a live provider check.
    const external = externalEvents?.error ? [] : (externalEvents?.data ?? [])

    return {
      busy: toProfileBusyWindows([...(ownEvents?.data ?? []), ...external]),
      liveVerified: false,
      providers: [],
    }
  }
}

export type LiveAvailabilityChecker = (
  window: { start: Date; end: Date },
) => Promise<{
  verified: boolean
  providers: Array<{ provider: string; state: 'verified' | 'failed' | 'not_connected'; checked_at: string }>
  conflicts: Array<{ start: string; end: string }>
}>

/**
 * Live provider projection, layered over a local one.
 *
 * `lib/scheduling/liveAvailability.ts` is a protected surface (AVL-001..002,
 * AVL-005, AVL-007..009); this wraps it and does not reimplement it. The
 * conflicts it returns are merged onto the local busy set rather than replacing
 * it, because a provider that reports nothing is not evidence that the owner's
 * own ScholarCal events do not exist.
 *
 * `liveVerified` is false whenever the underlying check did not verify, so a
 * caller enforcing AVL-002 can refuse to finalize instead of silently treating
 * a failed provider read as free time.
 */
export class LiveProviderSource implements AvailabilitySource {
  readonly kind = 'live'

  constructor(
    private readonly local: AvailabilitySource,
    private readonly check: LiveAvailabilityChecker,
  ) {}

  async load(window: AvailabilityWindow): Promise<AvailabilityLoad> {
    const base = await this.local.load(window)
    try {
      const live = await this.check({
        start: new Date(window.start),
        end: new Date(window.end),
      })
      return {
        busy: [...base.busy, ...toProfileBusyWindows(
          live.conflicts.map((conflict) => ({ start_time: conflict.start, end_time: conflict.end })),
        )],
        liveVerified: live.verified,
        providers: live.providers.map((provider) => ({
          provider: provider.provider,
          state: provider.state,
          checkedAt: provider.checked_at,
        })),
      }
    } catch {
      // Fail closed on the *verification flag*, not on the data. The caller
      // decides whether an unverified profile may finalize; suggestions can
      // still proceed from the local projection.
      return { ...base, liveVerified: false }
    }
  }
}

export async function buildAvailabilityProfile(input: {
  source: AvailabilitySource
  window: AvailabilityWindow
  timezone: string
  preferences?: SchedulingPreferences
  generatedAt?: string
}): Promise<AvailabilityProfile> {
  const loaded = await input.source.load(input.window)
  return new AvailabilityProfile({
    timezone: input.timezone,
    window: input.window,
    busy: loaded.busy,
    preferences: input.preferences,
    liveVerified: loaded.liveVerified,
    providers: loaded.providers,
    generatedAt: input.generatedAt,
  })
}
