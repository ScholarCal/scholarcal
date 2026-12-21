import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CASCADE_INDENT_FRACTION, computeEventPositions, clampToDay, eventBlockStackStyle, minutesSinceMidnight } from './eventLayout'
import type { LayoutEvent } from './eventLayout'

function makeEvent(id: string, startHour: number, startMin: number, endHour: number, endMin: number): LayoutEvent {
  const start = new Date(2026, 1, 27, startHour, startMin, 0, 0)
  const end = new Date(2026, 1, 27, endHour, endMin, 0, 0)
  return { id, start, end }
}

const HOUR_HEIGHT = 64

describe('computeEventPositions', () => {
  it('returns empty array for no events', () => {
    expect(computeEventPositions([], HOUR_HEIGHT)).toEqual([])
  })

  it('positions a single event correctly', () => {
    const events = [makeEvent('a', 10, 0, 11, 0)]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(1)
    const pos = positions[0]
    expect(pos.id).toBe('a')
    expect(pos.top).toBe(10 * HOUR_HEIGHT)
    expect(pos.height).toBe(HOUR_HEIGHT) // 1 hour
    expect(pos.left).toBe(0)
    expect(pos.width).toBe(1)
  })

  it('positions a 30-minute event correctly', () => {
    const events = [makeEvent('a', 14, 30, 15, 0)]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions[0].top).toBe(14.5 * HOUR_HEIGHT)
    expect(positions[0].height).toBe(HOUR_HEIGHT / 2)
  })

  it('packs two non-overlapping events full-width', () => {
    const events = [
      makeEvent('a', 9, 0, 10, 0),
      makeEvent('b', 11, 0, 12, 0),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(2)
    expect(positions[0].width).toBe(1)
    expect(positions[1].width).toBe(1)
  })

  it('TC-CAL-CASCADE-01: two overlapping events cascade — the later one is offset right and layered on top', () => {
    const events = [
      makeEvent('b', 10, 30, 12, 0),
      makeEvent('a', 10, 0, 11, 30),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(2)
    const posA = positions.find(p => p.id === 'a')!
    const posB = positions.find(p => p.id === 'b')!
    // The earlier event keeps the full width instead of stopping at the later one.
    expect(posA).toMatchObject({ left: 0, width: 1, layered: false })
    // The later one starts one indent to the right, reaches the right edge and sits above.
    expect(posB.left).toBeCloseTo(CASCADE_INDENT_FRACTION, 10)
    expect(posB.left + posB.width).toBeCloseTo(1, 10)
    expect(posB.layered).toBe(true)
    expect(posB.zIndex).toBeGreaterThan(posA.zIndex)
    // The earlier block's title row (above 10:30) and left strip stay uncovered.
    expect(posB.top - posA.top).toBe(HOUR_HEIGHT / 2)
  })

  it('TC-CAL-CASCADE-02: three overlapping events cascade one level each, each on top of the last', () => {
    const events = [
      makeEvent('a', 9, 0, 11, 0),
      makeEvent('b', 9, 30, 10, 30),
      makeEvent('c', 10, 0, 11, 30),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    const [a, b, c] = ['a', 'b', 'c'].map(id => positions.find(p => p.id === id)!)
    expect(a.left).toBe(0)
    expect(b.left).toBeCloseTo(CASCADE_INDENT_FRACTION, 10)
    expect(c.left).toBeCloseTo(2 * CASCADE_INDENT_FRACTION, 10)
    for (const pos of [a, b, c]) expect(pos.left + pos.width).toBeCloseTo(1, 10)
    expect(a.zIndex).toBeLessThan(b.zIndex)
    expect(b.zIndex).toBeLessThan(c.zIndex)
    expect([a.layered, b.layered, c.layered]).toEqual([false, true, true])
  })

  it('TC-CAL-CASCADE-03: nested overlaps indent by depth and return to the parent level once an event ends', () => {
    // a 9–13 holds b 10–11; c 10:30–11:30 overlaps both; d 12–12:30 only overlaps a.
    const events = [
      makeEvent('a', 9, 0, 13, 0),
      makeEvent('b', 10, 0, 11, 0),
      makeEvent('c', 10, 30, 11, 30),
      makeEvent('d', 12, 0, 12, 30),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    const left = Object.fromEntries(positions.map(p => [p.id, p.left / CASCADE_INDENT_FRACTION]))
    expect(left.a).toBeCloseTo(0, 10)
    expect(left.b).toBeCloseTo(1, 10)
    expect(left.c).toBeCloseTo(2, 10)
    // b and c have ended by noon, so d is only one level deep.
    expect(left.d).toBeCloseTo(1, 10)
  })

  it('TC-CAL-CASCADE-04: back-to-back events do not overlap and both stay full width', () => {
    const positions = computeEventPositions([makeEvent('a', 9, 0, 10, 0), makeEvent('b', 10, 0, 11, 0)], HOUR_HEIGHT)
    for (const pos of positions) expect(pos).toMatchObject({ left: 0, width: 1, layered: false })
  })

  it('TC-CAL-CASCADE-05: all-day events are left out of the timed layout', () => {
    const allDay: LayoutEvent = { ...makeEvent('holiday', 0, 0, 23, 59), allDay: true }
    const positions = computeEventPositions([allDay, makeEvent('a', 10, 0, 11, 0)], HOUR_HEIGHT)
    expect(positions.map(p => p.id)).toEqual(['a'])
    expect(positions[0]).toMatchObject({ left: 0, width: 1, layered: false })
  })

  it('TC-CAL-CASCADE-06: events starting together share the width side by side so no title is hidden', () => {
    // a 9–10 and b 9:15–11 start 15 minutes apart: layering would cover a's title.
    const positions = computeEventPositions([makeEvent('a', 9, 0, 10, 0), makeEvent('b', 9, 15, 11, 0), makeEvent('c', 10, 0, 11, 0)], HOUR_HEIGHT)
    const [a, b, c] = ['a', 'b', 'c'].map(id => positions.find(p => p.id === id)!)
    expect(a).toMatchObject({ left: 0, width: 0.5 })
    expect(b).toMatchObject({ left: 0.5, width: 0.5 })
    // c starts as a ends but while b runs: it cascades one level over b.
    expect(c.left).toBeCloseTo(CASCADE_INDENT_FRACTION, 10)
    expect(c.zIndex).toBeGreaterThan(b.zIndex)
  })

  it('TC-CAL-CASCADE-07: deep cascades keep every block readable and stay below the now line', () => {
    const events = Array.from({ length: 12 }, (_, i) => makeEvent(`e${i}`, 8, 0, 20, 0)).map((ev, i) => ({ ...ev, start: new Date(2026, 1, 27, 8 + i, 0) }))
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    for (const pos of positions) {
      expect(pos.width).toBeGreaterThanOrEqual(0.45 - 1e-9)
      expect(pos.left + pos.width).toBeLessThanOrEqual(1 + 1e-9)
      expect(pos.zIndex).toBeLessThan(20)
    }
  })

  it('TC-CAL-CASCADE-10: every block keeps a visible title row, including starts just past the side-by-side threshold', () => {
    const scenarios: LayoutEvent[][] = [
      // Devin round 1: B starts 25 min after A and C 5 min after B.
      [makeEvent('a', 9, 0, 12, 0), makeEvent('b', 9, 25, 10, 0), makeEvent('c', 9, 30, 10, 30)],
      [makeEvent('a', 9, 0, 11, 0), makeEvent('b', 9, 30, 10, 30), makeEvent('c', 10, 0, 11, 30)],
      [makeEvent('a', 9, 0, 13, 0), makeEvent('b', 10, 0, 11, 0), makeEvent('c', 10, 30, 11, 30), makeEvent('d', 12, 0, 12, 30)],
      [makeEvent('a', 9, 0, 10, 0), makeEvent('b', 9, 15, 11, 0), makeEvent('c', 10, 0, 11, 0), makeEvent('d', 10, 10, 10, 50)],
      [makeEvent('a', 8, 0, 12, 0), makeEvent('b', 8, 20, 9, 0), makeEvent('c', 8, 40, 10, 0), makeEvent('d', 9, 0, 9, 30), makeEvent('e', 9, 45, 11, 0)],
    ]
    const TITLE_PX = 14
    for (const events of scenarios) {
      const positions = computeEventPositions(events, HOUR_HEIGHT)
      for (const pos of positions) {
        const y = pos.top + TITLE_PX / 2
        const above = positions.filter((other) => other.zIndex > pos.zIndex && other.top <= y && other.top + other.height > y)
        // Some point of the title row (sampled across the block) is not under a higher block.
        const visible = Array.from({ length: 19 }, (_, i) => pos.left + (pos.width * (i + 1)) / 20)
          .some((x) => !above.some((other) => x > other.left + 1e-9 && x < other.left + other.width - 1e-9))
        expect(visible, `${events.map((e) => e.id).join(',')}: ${pos.id} title hidden`).toBe(true)
      }
    }
    const devin = computeEventPositions(scenarios[0], HOUR_HEIGHT)
    const [b, c] = ['b', 'c'].map(id => devin.find(p => p.id === id)!)
    // B and C share the width instead of C covering B.
    expect(c.left >= b.left + b.width - 1e-9 || c.left + c.width <= b.left + 1e-9).toBe(true)
  })

  it('TC-CAL-CASCADE-08: the block style is opaque, layered blocks get an outline and shadow', () => {
    const flat = eventBlockStackStyle({ zIndex: 10, layered: false }, '#3b82f638')
    expect(flat).toEqual({ zIndex: 10, backgroundColor: 'hsl(var(--background))', backgroundImage: 'linear-gradient(#3b82f638, #3b82f638)' })
    expect(eventBlockStackStyle({ zIndex: 11, layered: true }, '#3b82f638').boxShadow).toContain('0 0 0 1px hsl(var(--background))')
  })

  it('TC-CAL-CASCADE-09: both web views use the cascade style', () => {
    for (const file of ['src/components/WeekView.tsx', 'src/components/DayView.tsx']) {
      const source = readFileSync(path.resolve(__dirname, '../..', file), 'utf8')
      expect(source).toContain('...eventBlockStackStyle(pos,')
      expect(source).toContain('allDay: Boolean(ev.all_day)')
      expect(source).not.toMatch(/absolute z-10 rounded-lg/)
    }
  })

  it('enforces minimum height for very short events', () => {
    // 5-minute event
    const events = [makeEvent('a', 10, 0, 10, 5)]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions[0].height).toBeGreaterThanOrEqual(18)
  })

  it('handles zero-duration events (point-in-time like Canvas due dates)', () => {
    const events = [makeEvent('a', 15, 0, 15, 0)]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions[0].height).toBeGreaterThanOrEqual(18)
  })

  it('stacks two zero-duration events at the same time vertically', () => {
    const events = [
      makeEvent('a', 10, 0, 10, 0),
      makeEvent('b', 10, 0, 10, 0),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(2)
    const posA = positions.find(p => p.id === 'a')!
    const posB = positions.find(p => p.id === 'b')!
    // They should have different top values (stacked vertically)
    expect(posB.top).toBe(posA.top + 18) // MIN_HEIGHT_PX = 18
    // Both should be full width
    expect(posA.width).toBe(1)
    expect(posB.width).toBe(1)
  })

  it('stacks three zero-duration events at the same time sequentially', () => {
    const events = [
      makeEvent('a', 14, 0, 14, 0),
      makeEvent('b', 14, 0, 14, 0),
      makeEvent('c', 14, 0, 14, 0),
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(3)
    const tops = positions.map(p => p.top).sort((a, b) => a - b)
    expect(tops[1]).toBe(tops[0] + 18)
    expect(tops[2]).toBe(tops[0] + 36)
  })

  it('does not affect normal overlapping events when zero-duration events are present', () => {
    const events = [
      makeEvent('normal', 10, 0, 11, 0), // normal 1-hour event
      makeEvent('zero', 10, 0, 10, 0),   // zero-duration at same start
    ]
    const positions = computeEventPositions(events, HOUR_HEIGHT)
    expect(positions).toHaveLength(2)
    const posNormal = positions.find(p => p.id === 'normal')!
    const posZero = positions.find(p => p.id === 'zero')!
    // Normal event should keep its computed height (1 hour)
    expect(posNormal.height).toBe(HOUR_HEIGHT)
    // Zero-duration gets min height
    expect(posZero.height).toBeGreaterThanOrEqual(18)
  })
})

describe('clampToDay', () => {
  it('clamps a multi-day event to the given day', () => {
    const dayDate = new Date(2026, 1, 27)
    const start = new Date(2026, 1, 26, 20, 0) // day before
    const end = new Date(2026, 1, 28, 8, 0) // day after
    const { clampedStart, clampedEnd } = clampToDay(start, end, dayDate)
    expect(clampedStart.getDate()).toBe(27)
    expect(clampedStart.getHours()).toBe(0)
    expect(clampedEnd.getDate()).toBe(27)
    expect(clampedEnd.getHours()).toBe(23)
  })

  it('does not clamp events within the day', () => {
    const dayDate = new Date(2026, 1, 27)
    const start = new Date(2026, 1, 27, 10, 0)
    const end = new Date(2026, 1, 27, 14, 0)
    const { clampedStart, clampedEnd } = clampToDay(start, end, dayDate)
    expect(clampedStart.getTime()).toBe(start.getTime())
    expect(clampedEnd.getTime()).toBe(end.getTime())
  })
})

describe('minutesSinceMidnight', () => {
  it('returns correct minutes', () => {
    expect(minutesSinceMidnight(new Date(2026, 1, 27, 14, 30))).toBe(870)
    expect(minutesSinceMidnight(new Date(2026, 1, 27, 0, 0))).toBe(0)
  })
})
