import { it, expect } from 'vitest'
import * as fc from 'fast-check'
import { solveSchedule, type SolveRequest } from './index'

const minute = 60000
const origin = Date.parse('2026-05-11T09:00:00Z')
const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z')
const span = (a: number, b: number) => ({
  start: iso(origin + a * minute),
  end: iso(origin + b * minute),
})
const hours = (start: string, end: string) => ({ start, end })
const base: SolveRequest = {
  timezone: 'UTC',
  window: span(-60, 540),
  workingHours: { monday: hours('09:00', '17:00') },
  busy: [],
  durationMinutes: 30,
  bufferMinutes: 0,
  maxResults: 100,
}
function solve(r: SolveRequest) {
  const result = solveSchedule(r)
  if (result.status === 'error') throw Error(result.error)
  return result
}
function slots(r: SolveRequest) {
  const result = solve(r)
  if (result.status !== 'ok') throw Error(result.explanation.summary)
  return result.slots
}

const blocks = fc.array(
  fc
    .tuple(fc.integer({ min: -90, max: 540 }), fc.integer({ min: 1, max: 240 }))
    .map(([x, n]) => span(x, x + n)),
  { maxLength: 12 }
)
const requests = fc
  .record({
    busy: blocks,
    counterpartyBusy: blocks,
    durationMinutes: fc.integer({ min: 1, max: 510 }),
    bufferMinutes: fc.integer({ min: 0, max: 30 }),
    stepMinutes: fc.integer({ min: 1, max: 90 }),
    timezone: fc.constantFrom('UTC', 'America/New_York', 'Asia/Kathmandu'),
  })
  .map((x) => ({ ...base, ...x }))
type Sample = typeof requests extends fc.Arbitrary<infer T> ? T : never
function property(name: string, check: (r: Sample, result: ReturnType<typeof solve>) => void) {
  it(name, () =>
    fc.assert(
      fc.property(requests, (r) => check(r, solve(r))),
      { numRuns: 100 }
    )
  )
}
function clear(r: Sample, a: number, b: number, pad: number) {
  return [...r.busy, ...r.counterpartyBusy].every(
    (x) => a - pad >= Date.parse(x.end) || b + pad <= Date.parse(x.start)
  )
}
// Independent May 11 local offsets. The transition dates are exercised below.
function working(r: Sample, a: number, b: number) {
  const shift = r.timezone === 'UTC' ? 0 : r.timezone === 'Asia/Kathmandu' ? 345 : -240
  return (
    a >= Date.parse(r.window.start) &&
    b <= Date.parse(r.window.end) &&
    a >= origin - shift * minute &&
    b <= origin + (480 - shift) * minute
  )
}
property('half-open busy exclusion', (r, out) => {
  for (const s of out.slots ?? [])
    expect(clear(r, Date.parse(s.start), Date.parse(s.end), 0)).toBe(true)
})
property('elapsed duration and both buffers', (r, out) => {
  for (const s of out.slots ?? []) {
    const a = Date.parse(s.start),
      b = Date.parse(s.end)
    expect(b - a).toBe(r.durationMinutes * minute)
    expect(clear(r, a, b, r.bufferMinutes * minute)).toBe(true)
  }
})
property('window and local working hours', (r, out) => {
  for (const s of out.slots ?? [])
    expect(working(r, Date.parse(s.start), Date.parse(s.end))).toBe(true)
})
property('stable ranking under permutation and duplication', (r, out) => {
  expect(
    solve({
      ...r,
      busy: [...r.busy, ...r.busy].reverse(),
      counterpartyBusy: [...r.counterpartyBusy].reverse(),
    })
  ).toEqual(out)
  if (out.status === 'ok')
    out.slots.forEach((s, i) => {
      expect(s.score >= 0 && s.score <= 100).toBe(true)
      if (i) {
        const p = out.slots[i - 1]
        expect(p.score > s.score || (p.score === s.score && p.start < s.start)).toBe(true)
      }
    })
})
property('monotone no-slot accounting', (r, out) => {
  if (out.status !== 'no_slot') return
  const e = out.explanation
  const values = [
    e.windowMinutes,
    e.remainingAfterWorkingHoursMinutes,
    e.remainingAfterBusyMinutes,
    e.remainingAfterCounterpartyBusyMinutes,
    e.remainingAfterBufferMinutes,
    e.longestFreeGapMinutes,
    0,
  ]
  expect(values).toEqual([...values].sort((a, b) => b - a))
  expect(e.eliminations.reduce((n, x) => n + x.eliminatedMinutes, 0)).toBe(600)
  expect(e.longestFreeGapMinutes).toBeLessThan(r.durationMinutes)
})
property('no missed starts against a one-minute oracle', (r, out) => {
  if (out.status !== 'no_slot') return
  for (let a = Date.parse(r.window.start); a < Date.parse(r.window.end); a += minute) {
    const b = a + r.durationMinutes * minute
    if (working(r, a, b) && clear(r, a, b, r.bufferMinutes * minute)) throw Error(iso(a))
  }
})
it('finds a touching off-grid exact fit between two calendars', () => {
  expect(slots({ ...base, busy: [span(0, 7)], counterpartyBusy: [span(37, 480)] })).toMatchObject([
    span(7, 37),
  ])
})
it('allows exactly 15 minutes of clearance on both sides', () => {
  expect(
    slots({ ...base, busy: [span(0, 7)], counterpartyBusy: [span(67, 480)], bufferMinutes: 15 })
  ).toMatchObject([span(22, 52)])
})
it('preference changes the winner', () => {
  expect(slots({ ...base, preferredTimeOfDay: 'morning' })[0].start).toBe(span(0, 30).start)
  expect(slots({ ...base, preferredTimeOfDay: 'afternoon' })[0].start).toBe(span(180, 210).start)
})
function sunday(date: string, start: string, end: string, durationMinutes: number) {
  return {
    ...base,
    timezone: 'America/New_York',
    window: hours(date + 'T04:00:00Z', date + 'T23:00:00Z'),
    workingHours: { sunday: hours(start, end) },
    durationMinutes,
  }
}
const spring = '2026-03-08'
it('uses EDT after spring forward', () => {
  expect(slots(sunday(spring, '09:00', '17:00', 480))[0].localStart).toBe(
    spring + 'T09:00:00-04:00'
  )
})
it('spring jump leaves exactly three real hours', () => {
  expect(slots(sunday(spring, '01:00', '05:00', 180))).toMatchObject([
    hours(spring + 'T06:00:00Z', spring + 'T09:00:00Z'),
  ])
})
it('never schedules a skipped local range', () => {
  expect(solve(sunday(spring, '02:15', '02:45', 15))).toMatchObject({
    status: 'no_slot',
    explanation: { remainingAfterWorkingHoursMinutes: 0 },
  })
})
it('fall fold preserves five hours and both separate 01:15 starts', () => {
  const fall = '2026-11-01'
  expect(slots(sunday(fall, '00:00', '04:00', 300))).toMatchObject([
    hours(fall + 'T04:00:00Z', fall + 'T09:00:00Z'),
  ])
  expect(slots(sunday(fall, '01:15', '01:45', 30)).map((x) => x.localStart)).toEqual([
    fall + 'T01:15:00-04:00',
    fall + 'T01:15:00-05:00',
  ])
})
it('accounts for working hours, both calendars, buffer and duration', () => {
  expect(
    solve({ ...base, busy: [span(0, 200)], counterpartyBusy: [span(240, 480)], bufferMinutes: 10 })
      .explanation
  ).toMatchObject({
    longestFreeGapMinutes: 20,
    eliminations: ['working_hours', 'busy', 'counterparty_busy', 'buffer', 'duration'].map(
      (constraint, i) => ({ constraint, eliminatedMinutes: [120, 200, 240, 20, 20][i] })
    ),
  })
})
it('credits duration alone for a short gap', () => {
  expect(solve({ ...base, window: span(0, 29) }).explanation?.eliminations).toMatchObject([
    { constraint: 'duration', eliminatedMinutes: 29 },
  ])
})
it('finds the sole hour among 1,000 intervals', () => {
  const gap = 7 * 1440 + 300,
    end = 14 * 1440 + 720
  const cover = (a: number, b: number) =>
    Array.from({ length: 500 }, (_, i) =>
      span(a + Math.floor((i * (b - a)) / 500), a + Math.ceil(((i + 1) * (b - a)) / 500))
    )
  const workingHours = Object.fromEntries(
    ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'].map((d) => [
      d,
      hours('09:00', '17:00'),
    ])
  )
  expect(
    slots({
      ...base,
      timezone: 'America/New_York',
      window: span(240, end),
      workingHours,
      busy: cover(240, gap),
      counterpartyBusy: cover(gap + 60, end),
      durationMinutes: 60,
    })
  ).toMatchObject([span(gap, gap + 60)])
})
it('identifies invalid fields', () => {
  for (const override of [
    { timezone: 'Mars/Olympus' },
    { window: span(1, 1) },
    { busy: [span(2, 1)] },
    { stepMinutes: 0 },
    { workingHours: { monday: hours('20:00', '10:00') } },
  ]) {
    expect(solveSchedule({ ...base, ...override })).toMatchObject({
      status: 'error',
      error: expect.stringContaining(Object.keys(override)[0]),
    })
  }
})
