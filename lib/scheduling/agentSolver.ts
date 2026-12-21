import type { FinderPreferences, TimeSlot } from '../gatekeeper/alternativeFinder'
import { displayLabel, localHourInstant, type BusySpan, type FreeWindowOptions } from './freeWindows'
import { solveFreeGaps, solveSchedule } from './solver'

export function compareSlots(before: TimeSlot[], after: TimeSlot[]) {
  const key = (s: TimeSlot) => Date.parse(s.start) + '/' + Date.parse(s.end)
  const a = new Set(before.map(key))
  const b = new Set(after.map(key))
  const common = [...a].filter(k => b.has(k))
  const other = [...b].filter(k => a.has(k))
  return {
    missing: a.size - common.length,
    extra: b.size - common.length,
    reordered: common.filter((k, i) => k !== other[i]).length,
    noSlotDisagreements: Number(!before.length !== !after.length),
  }
}

// One accumulator per request, including all named assistant stretches.
// A timer race cannot interrupt synchronous JS. Check a shared CPU budget
// inside projection and scoring, and bound work between checkpoints.
export class AgentSolver {
  private readonly mode = process.env.SCHEDULING_SOLVER_MODE
  private remaining = 40
  private counts = { missing: 0, extra: 0, reordered: 0, noSlotDisagreements: 0, errors: 0, timeouts: 0 }
  private fallbacks = 0

  choose<T extends TimeSlot>(legacy: () => T[], solve: (check: () => void) => T[]): T[] {
    if (this.mode === 'off') return legacy()
    if (this.mode === 'on') {
      // A solver rejection (input caps, invalid input) degrades to the existing finder.
      try {
        return solve(() => {})
      } catch {
        this.fallbacks++
        return legacy()
      }
    }
    const original = legacy()
    const start = performance.now()
    const timeout = new Error('Budget exhausted')
    const check = () => {
      if (performance.now() - start >= this.remaining) throw timeout
    }
    try {
      check()
      const proposed = solve(check)
      check()
      const diff = compareSlots(original, proposed)
      for (const key of Object.keys(diff) as (keyof typeof diff)[]) this.counts[key] += diff[key]
    } catch (error) {
      if (error === timeout) this.counts.timeouts++
      else this.counts.errors++
    } finally {
      this.remaining -= performance.now() - start
    }
    return original
  }

  report() {
    if (this.mode === 'off') return
    if (this.mode === 'on') {
      if (!this.fallbacks) return
      try {
        console.info(JSON.stringify({ event: 'scheduling_solver_fallback', fallbacks: this.fallbacks }))
      } catch { /* Telemetry cannot change scheduling. */ }
      return
    }
    try {
      console.info(JSON.stringify({ event: 'scheduling_solver_shadow', ...this.counts }))
    } catch { /* Telemetry cannot change scheduling. */ }
  }
}

function clock(hour: number) {
  const minutes = Math.round(hour * 60)
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
}

function hours(start: number, end: number, weekdaysOnly = false) {
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
  return Object.fromEntries(days.slice(0, weekdaysOnly ? 5 : 7)
    .map(day => [day, { start: clock(start), end: clock(end) }]))
}

const iso = (ms: number) => new Date(ms).toISOString()
function intervals(events: BusySpan[], check: () => void) {
  return events.flatMap((e, i) => {
    if (i % 64 === 0) check()
    const start = Date.parse(e.start_time), end = Date.parse(e.end_time)
    return start < end ? [{ start: iso(start), end: iso(end) }] : []
  })
}

export function agentAlternatives(
  finder: { find(events: BusySpan[], duration: number, window: TimeSlot, prefs: FinderPreferences): TimeSlot[] },
  events: BusySpan[], duration: number, window: TimeSlot, prefs: FinderPreferences,
) {
  const run = new AgentSolver()
  const slots = run.choose(() => finder.find(events, duration, window, prefs), check => {
    const start = Date.parse(window.start), end = Date.parse(window.end)
    if (!(start < end)) return []
    if (end - start > 366 * 86400000 || events.length > 10000) throw new Error('Search too large')
    const result = solveSchedule({
      timezone: prefs.timezone ?? 'UTC',
      window: { start: iso(start), end: iso(end) },
      busy: intervals(events, check), durationMinutes: duration, bufferMinutes: 0,
      workingHours: prefs.workingHoursStart === 21 && prefs.workingHoursEnd === 27 ? 'night'
        : hours(prefs.workingHoursStart ?? 9, prefs.workingHoursEnd ?? 17, prefs.excludeWeekends ?? true),
      maxResults: prefs.maxResults ?? 5,
    }, check)
    if (result.status === 'error') throw new Error('Invalid scheduling input')
    return result.status === 'ok' ? result.slots.map(s => ({
      start: iso(Date.parse(s.start)), end: iso(Date.parse(s.end)),
    })) : []
  })
  run.report()
  return slots
}

export function solverWindows(events: BusySpan[], options: FreeWindowOptions & { now: Date }, check: () => void) {
  const { timezone, now, daysAhead = 7, dayStartHour = 9, dayEndHour = 21,
    minMinutes = 45, maxWindows = 21, bufferMinutes = 0 } = options
  if (events.length > 10000 || daysAhead > 366) throw new Error('Search too large')
  const night = dayStartHour === 21 && dayEndHour === 27
  const rounded = Math.ceil(now.getTime() / 900000) * 900000
  const start = night ? Math.max(rounded, localHourInstant(now, timezone, 0, 21)) : rounded
  const end = localHourInstant(now, timezone, daysAhead - (night ? 1 : 0), night ? 27 : 0)
  if (start >= end) return []
  const gaps = solveFreeGaps({
    timezone, window: { start: iso(start), end: iso(end) },
    workingHours: night ? 'night' : hours(dayStartHour, dayEndHour),
    busy: intervals(events.filter(e => !e.all_day), check),
    durationMinutes: minMinutes, bufferMinutes,
  }, check)
  return gaps.slice(0, maxWindows).map(([a, b]) => {
    check()
    return { start: iso(a), end: iso(b), minutes: Math.round((b - a) / 60000), display: displayLabel(a, b, timezone) }
  })
}
