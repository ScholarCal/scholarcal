import { describe, expect, it } from 'vitest'
import { findFreeWindows } from '@/lib/scheduling/freeWindows'
import {
  SpreadTimeOptionStrategy,
  keepsStatedClockTime,
  listTimeOptions,
  parseModelTimeOptions,
  resolveRequestedTimeFrame,
  statedClockTimes,
  timeFrameText,
} from './timeOptions'

// AST-009. Monday 2026-11-23, 2:35 PM in New York (EST, UTC-5).
const timezone = 'America/New_York'
const now = new Date('2026-11-23T19:35:00Z')
const openWeek = findFreeWindows([], { timezone, now, bufferMinutes: 15 })
const strategy = new SpreadTimeOptionStrategy()

describe('resolveRequestedTimeFrame (AST-009)', () => {
  it('reads "tonight" as an overnight window', () => {
    expect(resolveRequestedTimeFrame('cancel higgsfield tonight')).toMatchObject({ dayOffset: 0, fromHour: 21, toHour: 27, phrase: 'tonight' })
  })

  it('prefers the specific phrase over the bare day', () => {
    expect(resolveRequestedTimeFrame('gym tomorrow morning')).toMatchObject({ dayOffset: 1, fromHour: 6, toHour: 12 })
    expect(resolveRequestedTimeFrame('gym tomorrow')).toMatchObject({ dayOffset: 1, fromHour: 0, toHour: 24 })
  })

  it('returns null when no time frame was named', () => {
    expect(resolveRequestedTimeFrame('remind me to cancel elevenlabs')).toBeNull()
  })
})

describe('SpreadTimeOptionStrategy (AST-009)', () => {
  it('offers three spread-out times for "this evening" on an open calendar', () => {
    const result = strategy.pick({ windows: openWeek, timezone, now, frame: resolveRequestedTimeFrame('cancel higgsfield this evening') })
    expect(result.frameSatisfied).toBe(true)
    expect(result.options.map((option) => option.label)).toEqual(['Today 5:00 PM', 'Today 6:30 PM', 'Today 8:00 PM'])
  })

  it('never offers a time that overlaps an existing commitment', () => {
    const busy = [{ start_time: '2026-11-23T23:00:00Z', end_time: '2026-11-24T00:30:00Z' }] // 6:00-7:30 PM
    const windows = findFreeWindows(busy, { timezone, now, bufferMinutes: 15 })
    const result = strategy.pick({ windows, timezone, now, frame: resolveRequestedTimeFrame('this evening') })
    expect(result.options.length).toBeGreaterThan(0)
    for (const option of result.options) {
      const overlaps = Date.parse(option.start) < Date.parse(busy[0].end_time) && Date.parse(option.end) > Date.parse(busy[0].start_time)
      expect(overlaps).toBe(false)
    }
  })

  it('falls back to the next open times when this evening is full, and says so', () => {
    const busy = [{ start_time: '2026-11-23T21:00:00Z', end_time: '2026-11-24T03:00:00Z' }] // 4 PM-10 PM
    const windows = findFreeWindows(busy, { timezone, now, bufferMinutes: 15 })
    const result = strategy.pick({ windows, timezone, now, frame: resolveRequestedTimeFrame('this evening') })
    expect(result.frameSatisfied).toBe(false)
    expect(result.options.length).toBe(3)
    expect(result.options.every((option) => option.day !== 'Today' || Date.parse(option.end) <= Date.parse(busy[0].start_time))).toBe(true)
  })

  it('uses the earliest day with room when no frame was named', () => {
    const result = strategy.pick({ windows: openWeek, timezone, now, frame: null })
    expect(result.options).toHaveLength(3)
    expect(result.options.every((option) => option.day === 'Today')).toBe(true)
    expect(Date.parse(result.options[0].start)).toBeGreaterThan(now.getTime())
  })

  it('returns nothing when there is no free time at all', () => {
    expect(strategy.pick({ windows: [], timezone, now, frame: null })).toEqual({ options: [], frameSatisfied: true })
  })
})

describe('parseModelTimeOptions (AST-009)', () => {
  it('turns the model\'s local times into labelled options', () => {
    const options = parseModelTimeOptions([
      { date: '2026-11-23', start_time: '19:00', end_time: '19:30' },
      { date: '2026-11-24', start_time: '09:00' },
    ], { timezone, now })
    expect(options.map((option) => option.label)).toEqual(['Today 7:00 PM', 'Tomorrow 9:00 AM'])
    expect(options[0]).toMatchObject({ start: '2026-11-24T00:00:00.000Z', end: '2026-11-24T00:30:00.000Z' })
  })

  it('drops past, malformed and duplicate entries', () => {
    expect(parseModelTimeOptions([
      { date: '2026-11-23', start_time: '09:00' },
      { date: 'tonight', start_time: '19:00' },
      { date: '2026-11-23', start_time: '19:00' },
      { date: '2026-11-23', start_time: '19:00' },
      'nope',
    ], { timezone, now }).map((option) => option.label)).toEqual(['Today 7:00 PM'])
    expect(parseModelTimeOptions('nope', { timezone, now })).toEqual([])
  })
})

it('keeps the last full hour of tonight even when a free window starts after midnight', () => {
  const windows = findFreeWindows([{ start_time: '2026-11-24T02:00Z', end_time: '2026-11-24T07:00Z' }],
    { timezone, now, dayStartHour: 21, dayEndHour: 27, bufferMinutes: 0 })
  const result = strategy.pick({ windows, timezone, now, durationMinutes: 60, frame: resolveRequestedTimeFrame('tonight') })
  expect(result.options.map(option => option.start)).toEqual(['2026-11-24T07:00:00.000Z'])
})

describe('listTimeOptions', () => {
  it('names the day once when every option is on it', () => {
    const { options } = strategy.pick({ windows: openWeek, timezone, now, frame: resolveRequestedTimeFrame('this evening') })
    expect(listTimeOptions(options)).toBe('today at 5:00 PM, 6:30 PM or 8:00 PM')
  })
})

describe('timeFrameText (AST-009)', () => {
  const previous = 'schedule lunch tomorrow'

  it('lets a continuation inherit the day of the request before it', () => {
    expect(timeFrameText('and cancel higgsfield too', 'cancel highsfield tonight')).toContain('tonight')
  })

  it('never borrows a day for a new request or one that names its own date', () => {
    expect(timeFrameText('Schedule my registration session on November 25', previous)).toBe('Schedule my registration session on November 25')
    expect(timeFrameText('book the dentist on the 3rd too', previous)).toBe('book the dentist on the 3rd too')
    expect(timeFrameText('schedule gym', previous)).toBe('schedule gym')
    expect(timeFrameText('also gym tonight', previous)).toBe('also gym tonight')
  })

  it('treats an ordinal as a date only with calendar context', () => {
    expect(timeFrameText('and schedule my 2nd driving lesson too', 'workout tonight')).toContain('tonight')
    expect(timeFrameText('and the dentist on the 2nd too', 'workout tonight')).toBe('and the dentist on the 2nd too')
    expect(timeFrameText('also lunch the 2nd of december', 'workout tonight')).toBe('also lunch the 2nd of december')
    expect(timeFrameText('and book the dentist 2nd December too', 'gym tonight')).toBe('and book the dentist 2nd December too')
    expect(timeFrameText('also lunch 2 dec', 'gym tonight')).toBe('also lunch 2 dec')
    expect(timeFrameText('also lunch 2nd March', 'gym tonight')).toBe('also lunch 2nd March')
    expect(timeFrameText('also schedule my 2nd marathon training run', 'workout tonight')).toContain('tonight')
  })
})

describe('clock times the owner stated (AST-009)', () => {
  it('reads the ways people write a time', () => {
    expect(statedClockTimes('haircut at 10am')).toEqual([{ minutes: 600, meridiemKnown: true, role: 'start' }])
    expect(statedClockTimes('call at 3:30 p.m.')).toEqual([{ minutes: 930, meridiemKnown: true, role: 'start' }])
    expect(statedClockTimes('lunch at noon')).toEqual([{ minutes: 720, meridiemKnown: true, role: 'start' }])
    expect(statedClockTimes('standup 15:00')).toEqual([{ minutes: 900, meridiemKnown: true, role: 'start' }])
    expect(statedClockTimes('gym at 6:00')).toEqual([{ minutes: 360, meridiemKnown: false, role: 'start' }])
    expect(statedClockTimes('cancel higgsfield tonight')).toEqual([])
  })

  it('reads a limit or another timezone as not a fixed start', () => {
    expect(statedClockTimes('book a haircut before 10 AM tomorrow')).toEqual([{ minutes: 600, meridiemKnown: true, role: 'limit' }])
    expect(statedClockTimes('gym after 6pm')).toEqual([{ minutes: 1080, meridiemKnown: true, role: 'limit' }])
    expect(statedClockTimes('haircut at 10 AM Eastern')).toEqual([{ minutes: 600, meridiemKnown: true, role: 'other-zone' }])
    expect(statedClockTimes('call at 3pm ET')).toEqual([{ minutes: 900, meridiemKnown: true, role: 'other-zone' }])
    expect(statedClockTimes('a call tomorrow from 9 AM through 11 AM').map((clock) => clock.role)).toEqual(['limit', 'limit'])
    expect(statedClockTimes('call no later than 4pm').map((clock) => clock.role)).toEqual(['limit'])
    expect(statedClockTimes('call 9:00-11:00').map((clock) => clock.role)).toEqual(['limit', 'limit'])
    expect(statedClockTimes('call at 10 AM or anytime after 2 PM').map((clock) => clock.role)).toEqual(['start', 'open-alternative'])
    expect(statedClockTimes('call at 10 a.m. or any time after 2 p.m.').map((clock) => clock.role)).toEqual(['start', 'open-alternative'])
    expect(statedClockTimes('call at 10 AM Tuesday or 2 PM Thursday').map((clock) => clock.role)).toEqual(['start', 'start'])
    expect(statedClockTimes('call at 10 AM, done by 11 AM').map((clock) => clock.role)).toEqual(['start', 'limit'])
    expect(statedClockTimes('call at 10 AM Tuesday or Thursday, done by 11 AM').map((clock) => clock.role)).toEqual(['start', 'limit'])
    expect(statedClockTimes('call at 10am or 2pm').map((clock) => clock.role)).toEqual(['start', 'start'])
    expect(statedClockTimes('call at 3pm tomorrow')).toEqual([{ minutes: 900, meridiemKnown: true, role: 'start' }])
  })

  it('reads an excluded time, a second deadline and a shared AM/PM for what they are', () => {
    // "not at 10 AM or 2 PM" rules both out; neither is a start to hold the options to.
    expect(statedClockTimes('call tomorrow, but not at 10 AM or 2 PM').map((clock) => clock.role)).toEqual(['limit', 'limit'])
    expect(statedClockTimes('call tomorrow, any time except 10am').map((clock) => clock.role)).toEqual(['limit'])
    // "done by 11 AM or by noon" continues the deadline; 10 AM stays the fixed start.
    expect(statedClockTimes('call at 10 AM, done by 11 AM or by noon').map((clock) => clock.role)).toEqual(['start', 'limit', 'limit'])
    // ...but "or after 2 PM" opens a new window, so the start is no longer fixed.
    expect(statedClockTimes('call at 10 AM, done by 11 AM, or after 2 PM').map((clock) => clock.role)).toEqual(['start', 'limit', 'open-alternative'])
    // "10 or 11 AM": the AM belongs to both.
    expect(statedClockTimes('call tomorrow at 10 or 11 AM')).toEqual([
      { minutes: 600, meridiemKnown: true, role: 'start' },
      { minutes: 660, meridiemKnown: true, role: 'start' },
    ])
    expect(statedClockTimes('call before 10 or 11 AM').map((clock) => clock.role)).toEqual(['limit', 'limit'])
    expect(statedClockTimes('call March 5, 3pm')).toEqual([{ minutes: 900, meridiemKnown: true, role: 'start' }])
    expect(statedClockTimes('my 2nd call or 3pm')).toEqual([{ minutes: 900, meridiemKnown: true, role: 'start' }])
  })

  it('lets any open option through when no start is fixed', () => {
    const at = (iso: string) => ({ start: iso, end: iso, day: '', time: '', label: '' })
    const limit = [{ minutes: 600, meridiemKnown: true, role: 'limit' as const }]
    expect(keepsStatedClockTime(at('2026-11-24T13:00:00.000Z'), limit, 'America/New_York')).toBe(true)
  })

  it('allows either exact alternative and nothing else; an open alternative allows any open time', () => {
    const at = (iso: string) => ({ start: iso, end: iso, day: '', time: '', label: '' })
    const either = statedClockTimes('call at 10 AM or 2 PM')
    expect(keepsStatedClockTime(at('2026-11-24T15:00:00.000Z'), either, 'America/New_York')).toBe(true)
    expect(keepsStatedClockTime(at('2026-11-24T19:00:00.000Z'), either, 'America/New_York')).toBe(true)
    expect(keepsStatedClockTime(at('2026-11-24T18:00:00.000Z'), either, 'America/New_York')).toBe(false)
    const open = statedClockTimes('call at 10 a.m. or any time after 2 p.m.')
    expect(keepsStatedClockTime(at('2026-11-24T20:00:00.000Z'), open, 'America/New_York')).toBe(true)
  })

  it('keeps only options that start at a stated time', () => {
    const at = (iso: string) => ({ start: iso, end: iso, day: '', time: '', label: '' })
    const ten = [{ minutes: 600, meridiemKnown: true, role: 'start' as const }]
    expect(keepsStatedClockTime(at('2026-11-24T15:00:00.000Z'), ten, 'America/New_York')).toBe(true)
    expect(keepsStatedClockTime(at('2026-11-24T19:00:00.000Z'), ten, 'America/New_York')).toBe(false)
    expect(keepsStatedClockTime(at('2026-11-24T19:00:00.000Z'), [], 'America/New_York')).toBe(true)
    // "6:00" with no AM/PM allows either half of the day.
    expect(keepsStatedClockTime(at('2026-11-24T23:00:00.000Z'), [{ minutes: 360, meridiemKnown: false, role: 'start' }], 'America/New_York')).toBe(true)
  })
})
