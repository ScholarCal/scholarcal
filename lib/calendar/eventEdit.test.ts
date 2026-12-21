import { describe, expect, it } from 'vitest'
import { eventEditRange, moveEventStart } from './eventEdit'

describe('event time editing', () => {
  it('moves a 90-minute study block from AM to PM without shortening it', () => {
    const moved = moveEventStart({ date: '2026-09-19', time: '04:00', endDate: '2026-09-19', endTime: '05:30' }, '2026-09-19', '16:00')
    expect(moved).toEqual({ endDate: '2026-09-19', endTime: '17:30' })
    const times = eventEditRange({ date: '2026-09-19', time: '16:00', ...moved! })
    expect(new Date(times.start_time).getHours()).toBe(16)
    expect(new Date(times.end_time).getTime() - new Date(times.start_time).getTime()).toBe(90 * 60000)
  })

  it('preserves duration and explicitly advances the end date across midnight', () => {
    expect(moveEventStart({ date: '2026-09-19', time: '16:00', endDate: '2026-09-19', endTime: '18:00' }, '2026-09-20', '23:30'))
      .toEqual({ endDate: '2026-09-21', endTime: '01:30' })
  })

  it('does not silently turn a mistaken AM end into an overnight event', () => {
    expect(() => eventEditRange({ date: '2026-09-19', time: '16:00', endDate: '2026-09-19', endTime: '05:30' })).toThrow(/End time must be after/)
  })

  it('keeps multi-day timed events and inclusive all-day end dates', () => {
    const times = eventEditRange({ date: '2026-09-19', time: '23:00', endDate: '2026-09-20', endTime: '01:00' })
    expect(new Date(times.end_time).getDate()).toBe(20)
    const allDay = eventEditRange({ date: '2026-09-19', time: '', endDate: '2026-09-20', endTime: '', allDay: true })
    expect(new Date(allDay.end_time).getDate()).toBe(21)
  })

  it('rejects incomplete and impossible date/time fields', () => {
    for (const [date, time] of [['', '16:00'], ['2026-02-30', '16:00'], ['2026-09-19', '25:00']]) {
      expect(() => eventEditRange({ date, time, endDate: '2026-09-21', endTime: '17:00' })).toThrow()
    }
  })
})
