import { z } from 'zod'

const minute = 60000,
  day = 1440 * minute
type Span = [number, number]
const weekdays = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const
const clock = z.string().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?|24:00(?::00)?)$/)
const hours = z
  .object({ start: clock, end: clock })
  .refine((x) => x.start.padEnd(8, ':00') < x.end.padEnd(8, ':00'), 'Expected start before end')
const instant = z
  .string()
  .datetime({ offset: true })
  .transform(Date.parse)
  .pipe(z.number().finite())
const interval = z
  .object({ start: instant, end: instant })
  .refine((x) => x.start < x.end, 'Expected start before end')
  .transform(({ start, end }): Span => [start, end])
const presets = {
  morning: { start: '08:00', end: '12:00' },
  afternoon: { start: '12:00', end: '17:00' },
  evening: { start: '17:00', end: '21:00' },
}
const request = z.object({
  timezone: z.string().regex(/^[A-Za-z]/),
  window: interval,
  busy: z.array(interval),
  counterpartyBusy: z.array(interval).default([]),
  workingHours: z.record(z.string().toLowerCase().pipe(z.enum(weekdays)), hours.nullable()).or(z.literal('night')),
  preferredTimeOfDay: z.union([z.enum(['morning', 'afternoon', 'evening']), hours]).optional(),
  durationMinutes: z.number().int().positive(),
  bufferMinutes: z.number().int().nonnegative(),
  stepMinutes: z.number().int().min(1).max(1440).default(15),
  maxResults: z.number().int().positive().default(10),
})
export type SolveRequest = z.input<typeof request>
type Input = z.output<typeof request>
const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z')
function round(n: number) {
  // Haskell round breaks exact ties toward the even integer.
  const x = n * 100,
    lower = Math.floor(x)
  return (x - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(x)) / 100
}

function merge(spans: Span[]) {
  const result: Span[] = []
  for (const [a, b] of [...spans].sort(([x], [y]) => x - y)) {
    const last = result[result.length - 1]
    if (last && last[1] >= a) last[1] = Math.max(last[1], b)
    else result.push([a, b])
  }
  return result
}

function subtract(open: Span[], busy: Span[]) {
  const blocks = merge(busy),
    result: Span[] = []
  let i = 0
  for (const [a, b] of open) {
    let cursor = a
    while (i < blocks.length && blocks[i][0] < b) {
      const [lo, hi] = blocks[i]
      if (lo > cursor) result.push([cursor, lo])
      cursor = Math.max(cursor, hi)
      if (hi > b) break
      i++
    }
    if (cursor < b) result.push([cursor, b])
  }
  return result
}

export function zoneClock(timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
  function offset(t: number) {
    const label = fmt.formatToParts(t).find((p) => p.type === 'timeZoneName')!.value
    if (label === 'GMT') return 0
    const [h, m, s = 0] = label.slice(4).split(':').map(Number)
    return (label[3] === '-' ? -1 : 1) * ((h * 60 + m) * minute + s * 1000)
  }
  function local(t: number) {
    const shift = offset(t)
    return (
      iso(t + shift).slice(0, -1) + (shift < 0 ? '-' : '+') + iso(Math.abs(shift)).slice(11, 16)
    )
  }
  return { offset, local }
}

// Project wall-clock ranges separately on each constant-offset UTC segment.
// A repeated hour has two images and a skipped hour has none.
function project(r: Input, offset: (t: number) => number, check: () => void) {
  const [start, end] = r.window
  const pref = r.preferredTimeOfDay
  const range = typeof pref === 'string' ? presets[pref] : pref
  const work: Span[] = [],
    preferred: Span[] = [],
    grid: number[] = []
  const step = r.stepMinutes * minute
  let left = start
  while (left < end) {
    check()
    const shift = offset(left)
    // Probe at six-hour intervals and bisect any IANA transition.
    let right = Math.min(left + 360 * minute, end)
    if (offset(right - 1) !== shift) {
      let lo = left,
        hi = right - 1
      while (hi - lo > 1) {
        const mid = lo + Math.floor((hi - lo) / 2)
        if (offset(mid) === shift) lo = mid
        else hi = mid
      }
      right = hi
    }
    for (let d = Math.floor((left + shift) / day) * day; d < right + shift; d += day) {
      const at = (time: string) =>
        d - shift + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) * minute + Number(time.slice(6)) * 1000
      const add = (list: Span[], h?: z.infer<typeof hours> | null) => {
        if (!h) return
        const a = Math.max(left, at(h.start)),
          b = Math.min(right, at(h.end))
        if (a < b) list.push([a, b])
      }
      if (r.workingHours === 'night') {
        add(work, { start: '00:00', end: '03:00' })
        add(work, { start: '21:00', end: '24:00' })
      } else add(work, r.workingHours[weekdays[new Date(d).getUTCDay()]])
      add(preferred, range)
    }
    for (let t = Math.ceil((left + shift) / step) * step - shift; t < right; t += step) grid.push(t)
    left = right
  }
  return { work: merge(work), preferred: merge(preferred), grid, range }
}

function explain(r: Input, work: Span[], free: Span[]) {
  const first = subtract(work, r.busy),
    second = subtract(first, r.counterpartyBusy)
  const totals = [[r.window], work, first, second, free, []].map(
    (xs) => xs.reduce((n, [a, b]) => n + b - a, 0) / minute
  )
  const longestFreeGapMinutes = round(free.reduce((n, [a, b]) => Math.max(n, b - a), 0) / minute)
  const eliminations = ['working_hours', 'busy', 'counterparty_busy', 'buffer', 'duration']
    .map((constraint, i) => {
      const eliminatedMinutes = round(totals[i] - totals[i + 1])
      const m = eliminatedMinutes + 'm'
      const detail = [
        `Outside configured working hours in ${r.timezone} (${m})`,
        `Primary busy intervals removed ${m} inside working hours`,
        `Counterparty busy intervals removed ${m}`,
        `${r.bufferMinutes}m transition buffers removed ${m}`,
        `${free.length} free gap(s) remained, longest ${longestFreeGapMinutes}m < required ${r.durationMinutes}m`,
      ][i]
      return { constraint, eliminatedMinutes, detail }
    })
    .filter((e) => e.eliminatedMinutes > 0)
  const [
    windowMinutes,
    remainingAfterWorkingHoursMinutes,
    remainingAfterBusyMinutes,
    remainingAfterCounterpartyBusyMinutes,
    remainingAfterBufferMinutes,
  ] = totals.map(round)
  const parts = eliminations.map((e) => `${e.constraint} (${e.eliminatedMinutes}m)`).join(', ')
  return {
    summary: `No ${
      r.durationMinutes
    }m slot available in ${windowMinutes}m window; longest free gap ${longestFreeGapMinutes}m. Eliminated by: ${
      parts || 'none'
    }`,
    windowMinutes,
    remainingAfterWorkingHoursMinutes,
    remainingAfterBusyMinutes,
    remainingAfterCounterpartyBusyMinutes,
    remainingAfterBufferMinutes,
    longestFreeGapMinutes,
    eliminations,
  }
}

function prepare(input: unknown, check: () => void) {
  check()
  const parsed = request.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { status: 'error' as const, error: issue.path.join('.') + ' ' + issue.message }
  }
  const r = parsed.data
  const { timezone } = r
  let zone
  try {
    zone = zoneClock(timezone)
  } catch {
    return { status: 'error' as const, error: 'Invalid timezone ' + timezone }
  }
  const { work, preferred, grid, range } = project(r, zone.offset, check)
  const pad = r.bufferMinutes * minute,
    duration = r.durationMinutes * minute
  const free = subtract(
    work,
    [...r.busy, ...r.counterpartyBusy].map(([a, b]) => [a - pad, b + pad])
  )
  check()
  return { status: 'ready' as const, r, zone, work, preferred, grid, range, duration, free }
}

// Assistant context needs maximal stretches, not a top-k sample of meeting starts.
export function solveFreeGaps(input: unknown, check: () => void) {
  const result = prepare(input, check)
  if (result.status === 'error') throw new Error('Invalid scheduling input')
  return result.free.filter(([a, b]) => b - a >= result.duration)
}

export function solveSchedule(input: unknown, check: () => void = () => {}) {
  const result = prepare(input, check)
  if (result.status === 'error') return result
  const { r, zone, work, preferred, grid, range, duration, free } = result
  const {
    timezone,
    window: [from, to],
    preferredTimeOfDay: pref,
  } = r
  const candidates: { start: number; end: number; score: number; reason: string }[] = []
  let i = 0
  for (const [a, b] of free) {
    const latest = b - duration
    if (latest < a) continue
    const starts = new Set([a, latest])
    while (i < grid.length && grid[i] < a) i++
    while (i < grid.length && grid[i] <= latest) starts.add(grid[i++])
    for (const start of starts) {
      if (candidates.length % 32 === 0) check()
      const end = start + duration
      const overlap =
        preferred.reduce((n, [x, y]) => n + Math.max(0, Math.min(y, end) - Math.max(x, start)), 0) /
        duration
      const match = !pref ? 20 : overlap >= 0.9999 ? 40 : round(40 * overlap)
      const label = typeof pref === 'string' ? pref : 'window'
      const description =
        overlap >= 0.9999 ? 'inside' : overlap > 0 ? 'partially overlaps' : 'outside'
      const reason = range
        ? `${description} preferred ${label} (${range.start}-${range.end}) (+${match})`
        : 'no time-of-day preference (+20)'
      const early =
        to - from === duration ? 30 : round(30 * (1 - (start - from) / (to - from - duration)))
      const wall = new Date(start + zone.offset(start))
      const m = wall.getUTCSeconds() || wall.getUTCMilliseconds() ? -1 : wall.getUTCMinutes()
      const [align, text] =
        m === 0
          ? ([15, 'starts on the hour :00'] as const)
          : m === 30
          ? ([10, 'starts on half-hour :30'] as const)
          : m === 15 || m === 45
          ? ([5, 'starts on quarter-hour'] as const)
          : ([0, 'boundary start'] as const)
      const extra = (latest - a) / minute,
        slack = round(15 * Math.min(1, extra / 60))
      candidates.push({
        start,
        end,
        score: round(match + early + align + slack),
        reason: `${reason}; ${text} (+${align}); earliness (+${early}); ${round(
          extra
        )}m gap slack (+${slack})`,
      })
    }
  }
  if (!candidates.length)
    return { status: 'no_slot' as const, timezone, explanation: explain(r, work, free) }
  candidates.sort((a, b) => b.score - a.score || a.start - b.start || a.end - b.end)
  const slots = candidates
    .slice(0, r.maxResults)
    .map(({ start, end, ...rest }) => ({
      ...rest,
      start: iso(start),
      end: iso(end),
      localStart: zone.local(start),
      localEnd: zone.local(end),
    }))
  return { status: 'ok' as const, timezone, slots, totalCandidatesConsidered: candidates.length }
}
