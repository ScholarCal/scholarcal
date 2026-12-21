/**
 * The times to offer back when a proposed meeting does not work.
 *
 * Accept and Decline were the only answers available, so a proposal that was
 * merely inconvenient had to be declined outright and rebuilt by hand. This
 * produces the third answer: a handful of times the owner is actually free,
 * drawn from their own calendar, inside the window the other side asked about.
 *
 * Pure, with `now` injected — the times a person is offered must not depend on
 * when a test happens to run.
 */

import { AgentSolver, solverWindows } from '@/lib/scheduling/agentSolver'
import { findFreeWindows, type BusySpan } from '@/lib/scheduling/freeWindows'

export type CounterSlot = {
  start_time: string
  end_time: string
  timezone: string
}

export type CounterProposalInput = {
  /** Everything already on the owner's calendar. */
  busy: BusySpan[]
  timezone: string
  durationMinutes: number
  /** The negotiation's own window. Nothing outside it is a useful answer. */
  timeframe: { start: string; end: string }
  now?: Date
  /** How many times to offer. Three is enough to choose from, few enough to read. */
  maxSlots?: number
  /** Breathing room around existing events. */
  bufferMinutes?: number
  dayStartHour?: number
  dayEndHour?: number
  /**
   * Times the other side already proposed. Offering one of them back is not a
   * counter-proposal, it is an accept written confusingly.
   */
  exclude?: Array<{ start_time: string }>
}

const MS_PER_MINUTE = 60_000
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE
/** Meetings start on a quarter hour; 10:07 is not an offer anyone makes. */
const SLOT_GRANULARITY_MINUTES = 15
/** Enough choice from one gap without walking a whole free day. */
const MAX_SLOTS_PER_WINDOW = 8

function roundUpTo(ms: number, minutes: number): number {
  const step = minutes * MS_PER_MINUTE
  return Math.ceil(ms / step) * step
}

function localDayKey(ms: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

/**
 * Up to `maxSlots` free times, at most one per free window and spread across
 * separate days before doubling up.
 *
 * The spread matters: three options inside one Tuesday afternoon is one option
 * as far as the recipient is concerned, because whatever made that afternoon
 * impossible probably rules out all three.
 */
export function buildCounterProposal(input: CounterProposalInput): CounterSlot[] {
  const {
    busy,
    timezone,
    durationMinutes,
    timeframe,
    now = new Date(),
    maxSlots = 3,
    bufferMinutes = 0,
    dayStartHour,
    dayEndHour,
    exclude = [],
  } = input

  if (durationMinutes <= 0 || maxSlots <= 0) return []

  const frameStart = Date.parse(timeframe.start)
  const frameEnd = Date.parse(timeframe.end)
  if (Number.isNaN(frameStart) || Number.isNaN(frameEnd)) return []

  // Never offer a time that has already passed, however the window was written.
  const earliest = Math.max(frameStart, now.getTime())
  if (earliest >= frameEnd) return []

  const durationMs = durationMinutes * MS_PER_MINUTE
  // `findFreeWindows` scans whole local days from today, so the last day of the
  // window needs its own place in the count. Rounding alone loses it: a window
  // ending tomorrow at 14:00 is under one day away, and scanning "one day"
  // covers only today — the window was never looked at.
  const daysAhead = Math.max(1, Math.ceil((frameEnd - now.getTime()) / MS_PER_DAY) + 1)

  const options = {
    timezone,
    now,
    daysAhead,
    minMinutes: durationMinutes,
    bufferMinutes,
    maxWindows: 60,
    ...(dayStartHour !== undefined ? { dayStartHour } : {}),
    ...(dayEndHour !== undefined ? { dayEndHour } : {}),
  }
  const run = new AgentSolver()
  const windows = run.choose(() => findFreeWindows(busy, options), check => solverWindows(busy, options, check))
  run.report()

  const excluded = new Set(
    exclude
      .map((slot) => Date.parse(slot.start_time))
      .filter((ms) => !Number.isNaN(ms)),
  )

  type Candidate = { startMs: number; endMs: number; day: string }
  const candidates: Candidate[] = []

  for (const window of windows) {
    const windowStart = Date.parse(window.start)
    const windowEnd = Date.parse(window.end)
    if (Number.isNaN(windowStart) || Number.isNaN(windowEnd)) continue

    // Walk the whole gap rather than only its first slot. A five-hour window
    // holds several possible meetings, and taking only the first meant that
    // excluding it — because the sender had already proposed that time —
    // discarded every other time in the window with it.
    let startMs = roundUpTo(Math.max(windowStart, earliest), SLOT_GRANULARITY_MINUTES)
    for (let taken = 0; taken < MAX_SLOTS_PER_WINDOW; taken += 1) {
      const endMs = startMs + durationMs
      // The meeting has to fit in the gap and inside the window that was asked about.
      if (endMs > windowEnd || endMs > frameEnd) break
      if (!excluded.has(startMs)) {
        candidates.push({ startMs, endMs, day: localDayKey(startMs, timezone) })
      }
      // Stepping by the duration keeps the offered times from overlapping
      // each other, so choosing one never invalidates the rest.
      startMs += durationMs
    }
  }

  candidates.sort((left, right) => left.startMs - right.startMs)

  // First pass takes the earliest slot on each distinct day; a second pass
  // fills any remaining places when there were not enough days to go round.
  const chosen: Candidate[] = []
  const usedDays = new Set<string>()
  for (const candidate of candidates) {
    if (chosen.length >= maxSlots) break
    if (usedDays.has(candidate.day)) continue
    usedDays.add(candidate.day)
    chosen.push(candidate)
  }
  for (const candidate of candidates) {
    if (chosen.length >= maxSlots) break
    if (chosen.some((picked) => picked.startMs === candidate.startMs)) continue
    chosen.push(candidate)
  }

  return chosen
    .sort((left, right) => left.startMs - right.startMs)
    .map((candidate) => ({
      start_time: new Date(candidate.startMs).toISOString(),
      end_time: new Date(candidate.endMs).toISOString(),
      timezone,
    }))
}
