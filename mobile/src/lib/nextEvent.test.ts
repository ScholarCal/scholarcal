import { expect, it } from 'vitest'
import type { CalendarEvent } from '../types'
import { nextTimedEvent } from '../../../lib/calendar/nextTimedEvent'

it('finds the soonest upcoming timed event within the day', () => {
  const now = Date.UTC(2026, 10, 19, 10)
  const event = (hours: number, status = 'confirmed', all_day = false) => ({
    id: String(hours), start_time: new Date(now + hours * 3600000).toISOString(), status, all_day,
  }) as CalendarEvent
  const candidates = [event(1, 'cancelled'), event(3), event(-1), event(0.5, 'confirmed', true), event(2)]
  expect(nextTimedEvent(candidates, now)?.id).toBe('2')
  expect(nextTimedEvent([event(25)], now)).toBeUndefined()
})
