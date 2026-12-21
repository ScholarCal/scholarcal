import { describe, expect, it } from 'vitest'
import { dedupeIcalSubscriptionEvents } from './icalDedup'

type Event = {
  id: string
  provider: 'local' | 'canvas'
  source?: string | null
  title: string
  start_time: string
  end_time: string
}

const localIcal = (id: string, overrides: Partial<Event> = {}): Event => ({
  id,
  provider: 'local',
  source: 'ical_subscription',
  title: 'Assignment 2 [CEN3062C]',
  start_time: '2026-07-26T12:00:00.000Z',
  end_time: '2026-07-26T13:00:00.000Z',
  ...overrides,
})

describe('dedupeIcalSubscriptionEvents', () => {
  it('collapses exact active iCal twins created by concurrent syncs', () => {
    expect(dedupeIcalSubscriptionEvents([localIcal('linked'), localIcal('orphan')]).map((e) => e.id))
      .toEqual(['linked'])
  })

  it('normalizes harmless title whitespace when identifying a twin', () => {
    expect(dedupeIcalSubscriptionEvents([
      localIcal('first'),
      localIcal('second', { title: '  Assignment   2 [CEN3062C]  ' }),
    ])).toHaveLength(1)
  })

  it('preserves distinct times, non-iCal sources, and external providers', () => {
    const events = [
      localIcal('base'),
      localIcal('other-time', { start_time: '2026-07-26T13:00:00.000Z' }),
      localIcal('manual', { source: 'manual' }),
      localIcal('canvas', { provider: 'canvas', source: 'canvas' }),
    ]
    expect(dedupeIcalSubscriptionEvents(events)).toEqual(events)
  })
})
