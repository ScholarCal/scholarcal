import { describe, it, expect } from 'vitest'
import { computeNewTimes, computeNewTimesDateOnly } from './calendarDragUtils'

describe('computeNewTimes', () => {
  it('moves event to new day and time, preserving duration', () => {
    const originalStart = new Date(2026, 1, 23, 10, 0).toISOString()
    const originalEnd = new Date(2026, 1, 23, 11, 30).toISOString()
    const targetDate = new Date(2026, 1, 24)
    const { newStart, newEnd } = computeNewTimes(originalStart, originalEnd, targetDate, 14, 0)

    const s = new Date(newStart)
    const e = new Date(newEnd)
    expect(s.getDate()).toBe(24)
    expect(s.getHours()).toBe(14)
    expect(s.getMinutes()).toBe(0)
    expect(e.getHours()).toBe(15)
    expect(e.getMinutes()).toBe(30)
  })

  it('moves to half-hour slot', () => {
    const originalStart = new Date(2026, 1, 23, 8, 0).toISOString()
    const originalEnd = new Date(2026, 1, 23, 9, 0).toISOString()
    const targetDate = new Date(2026, 1, 23)
    const { newStart, newEnd } = computeNewTimes(originalStart, originalEnd, targetDate, 16, 30)

    const s = new Date(newStart)
    const e = new Date(newEnd)
    expect(s.getHours()).toBe(16)
    expect(s.getMinutes()).toBe(30)
    expect(e.getHours()).toBe(17)
    expect(e.getMinutes()).toBe(30)
  })

  it('preserves duration for multi-hour events', () => {
    const originalStart = new Date(2026, 1, 23, 9, 0).toISOString()
    const originalEnd = new Date(2026, 1, 23, 12, 0).toISOString()
    const targetDate = new Date(2026, 1, 25)
    const { newStart, newEnd } = computeNewTimes(originalStart, originalEnd, targetDate, 8, 0)

    const dur = new Date(newEnd).getTime() - new Date(newStart).getTime()
    expect(dur).toBe(3 * 60 * 60 * 1000)
  })
})

describe('computeNewTimesDateOnly', () => {
  it('shifts date but keeps same time-of-day', () => {
    // Use local-time constructor so getHours() matches expectations
    const orig = new Date(2026, 1, 23, 10, 30, 0, 0)
    const originalStart = orig.toISOString()
    const originalEnd = new Date(2026, 1, 23, 11, 30, 0, 0).toISOString()
    const targetDate = new Date(2026, 1, 27)
    const { newStart, newEnd } = computeNewTimesDateOnly(originalStart, originalEnd, targetDate)

    const s = new Date(newStart)
    const e = new Date(newEnd)
    expect(s.getDate()).toBe(27)
    expect(s.getHours()).toBe(10)
    expect(s.getMinutes()).toBe(30)
    expect(e.getDate()).toBe(27)
    expect(e.getHours()).toBe(11)
    expect(e.getMinutes()).toBe(30)
  })

  it('preserves duration', () => {
    const originalStart = new Date(2026, 1, 23, 14, 0).toISOString()
    const originalEnd = new Date(2026, 1, 23, 16, 0).toISOString()
    const targetDate = new Date(2026, 1, 28)
    const { newStart, newEnd } = computeNewTimesDateOnly(originalStart, originalEnd, targetDate)

    const dur = new Date(newEnd).getTime() - new Date(newStart).getTime()
    expect(dur).toBe(2 * 60 * 60 * 1000)
  })
})
