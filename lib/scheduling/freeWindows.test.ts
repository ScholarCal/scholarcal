import { describe, expect, it } from 'vitest'
import { findFreeWindows } from './freeWindows'

// Noon UTC = 8 AM in New York (EDT) on 2026-07-20, a Monday.
const NOW = new Date('2026-07-20T12:00:00.000Z')
const TZ = 'America/New_York'

describe('findFreeWindows', () => {
  it('returns the whole schedulable day when nothing is booked', () => {
    const windows = findFreeWindows([], { timezone: TZ, now: NOW, daysAhead: 1 })
    expect(windows).toHaveLength(1)
    expect(windows[0].start).toBe('2026-07-20T13:00:00.000Z') // 9 AM EDT
    expect(windows[0].end).toBe('2026-07-21T01:00:00.000Z') // 9 PM EDT
    expect(windows[0].minutes).toBe(720)
    expect(windows[0].display).toContain('Mon, Jul 20')
  })

  it('splits the day around busy events and drops short gaps', () => {
    const windows = findFreeWindows([
      { start_time: '2026-07-20T14:00:00.000Z', end_time: '2026-07-20T15:00:00.000Z' }, // 10–11 AM
      { start_time: '2026-07-20T15:30:00.000Z', end_time: '2026-07-20T17:00:00.000Z' }, // 11:30–1 PM (30 min gap dropped)
    ], { timezone: TZ, now: NOW, daysAhead: 1 })
    expect(windows.map((window) => [window.start, window.end])).toEqual([
      ['2026-07-20T13:00:00.000Z', '2026-07-20T14:00:00.000Z'],
      ['2026-07-20T17:00:00.000Z', '2026-07-21T01:00:00.000Z'],
    ])
  })

  it('starts today from the current time, rounded to the next quarter hour', () => {
    const midDay = new Date('2026-07-20T18:05:00.000Z') // 2:05 PM EDT
    const windows = findFreeWindows([], { timezone: TZ, now: midDay, daysAhead: 1 })
    expect(windows[0].start).toBe('2026-07-20T18:15:00.000Z')
  })

  it('ignores all-day events and covers multiple days', () => {
    const windows = findFreeWindows([
      { start_time: '2026-07-21T00:00:00.000Z', end_time: '2026-07-22T00:00:00.000Z', all_day: true },
    ], { timezone: TZ, now: NOW, daysAhead: 2 })
    expect(windows).toHaveLength(2)
    expect(windows[1].display).toContain('Tue, Jul 21')
  })

  it('caps the number of returned windows', () => {
    const windows = findFreeWindows([], { timezone: TZ, now: NOW, daysAhead: 14, maxWindows: 5 })
    expect(windows).toHaveLength(5)
  })
})

describe('findFreeWindows buffering', () => {
  // The back-to-back complaint: the assistant was handed a window starting the
  // instant a meeting ended, so proposing 9-10 then 10-11 was a legal answer to
  // the context it had. Padding busy spans removes those times from the window
  // set, so an adjacent proposal is no longer expressible.
  const BUSY = [
    { start_time: '2026-07-20T14:00:00.000Z', end_time: '2026-07-20T15:00:00.000Z' }, // 10–11 AM
  ]

  it('leaves the window unpadded by default, so existing callers are unchanged', () => {
    const windows = findFreeWindows(BUSY, { timezone: TZ, now: NOW, daysAhead: 1 })
    expect(windows[0].end).toBe('2026-07-20T14:00:00.000Z')
    expect(windows[1].start).toBe('2026-07-20T15:00:00.000Z')
  })

  it('pads both sides of a busy span by the buffer', () => {
    const windows = findFreeWindows(BUSY, { timezone: TZ, now: NOW, daysAhead: 1, bufferMinutes: 15 })
    // Window before ends 15 min early; window after starts 15 min late.
    expect(windows[0].end).toBe('2026-07-20T13:45:00.000Z')
    expect(windows[1].start).toBe('2026-07-20T15:15:00.000Z')
  })

  it('merges spans whose buffers overlap instead of emitting a sliver between them', () => {
    const windows = findFreeWindows([
      { start_time: '2026-07-20T14:00:00.000Z', end_time: '2026-07-20T15:00:00.000Z' }, // 10–11
      { start_time: '2026-07-20T15:20:00.000Z', end_time: '2026-07-20T16:00:00.000Z' }, // 11:20–12
    ], { timezone: TZ, now: NOW, daysAhead: 1, bufferMinutes: 15 })
    // The 20-minute gap is entirely consumed by buffer, so no window may begin
    // inside it. The window after the second event is expected and fine.
    const gapStart = new Date('2026-07-20T15:00:00.000Z').getTime()
    const gapEnd = new Date('2026-07-20T15:20:00.000Z').getTime()
    for (const w of windows) {
      const start = new Date(w.start).getTime()
      expect(start >= gapStart && start < gapEnd).toBe(false)
    }
    expect(windows.some((w) => w.start === '2026-07-20T16:15:00.000Z')).toBe(true)
  })

  it('does not let a buffer push a window outside working hours', () => {
    const windows = findFreeWindows([
      { start_time: '2026-07-20T13:00:00.000Z', end_time: '2026-07-20T14:00:00.000Z' }, // 9–10, at day open
    ], { timezone: TZ, now: NOW, daysAhead: 1, bufferMinutes: 15 })
    // No zero/negative-length window before the 9 AM event.
    expect(windows.every((w) => w.minutes > 0)).toBe(true)
    expect(windows[0].start).toBe('2026-07-20T14:15:00.000Z')
  })

  it('treats a zero buffer as no buffer', () => {
    const a = findFreeWindows(BUSY, { timezone: TZ, now: NOW, daysAhead: 1, bufferMinutes: 0 })
    const b = findFreeWindows(BUSY, { timezone: TZ, now: NOW, daysAhead: 1 })
    expect(a).toEqual(b)
  })
})
