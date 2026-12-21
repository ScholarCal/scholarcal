import { describe, expect, it } from 'vitest'
import { excludeCanonicalReplicaOccurrences, recurrenceMasterId } from './replicaProjectionFilter'
import type { NormalizedEvent } from './types'

function event(provider: 'google' | 'microsoft', id: string, masterId?: string): NormalizedEvent {
  return {
    provider,
    externalCalendarId: 'calendar',
    externalEventId: id,
    sourceType: 'event',
    title: id,
    description: null,
    location: null,
    startTime: '2026-08-03T02:00:00.000Z',
    endTime: '2026-08-03T04:00:00.000Z',
    allDay: false,
    timezone: 'America/Jamaica',
    status: 'confirmed',
    sourceMetadata: masterId ? { [provider === 'google' ? 'recurringEventId' : 'seriesMasterId']: masterId } : {},
    contentHash: '',
    lastSeenAt: '',
    isStale: false,
    userId: 'user-1',
    createdAt: '',
    updatedAt: '',
  }
}

function dbWithReplica(masterId: string) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    neq: () => Promise.resolve({ data: [{ external_event_id: masterId }], error: null }),
  }
  return { from: () => chain }
}

describe('canonical replica projection filtering', () => {
  it('reads provider-specific recurrence master IDs', () => {
    expect(recurrenceMasterId(event('google', 'occurrence', 'google-master'))).toBe('google-master')
    expect(recurrenceMasterId(event('microsoft', 'occurrence', 'microsoft-master'))).toBe('microsoft-master')
  })

  it('drops expanded occurrences only for ScholarCal-owned provider series', async () => {
    const events = [
      event('google', 'our-occurrence', 'our-master'),
      event('google', 'their-occurrence', 'their-master'),
      event('google', 'single'),
    ]
    const filtered = await excludeCanonicalReplicaOccurrences(dbWithReplica('our-master'), {
      userId: 'user-1',
      provider: 'google',
      events,
    })
    expect(filtered.map((item) => item.externalEventId)).toEqual(['their-occurrence', 'single'])
  })

  it('keeps compatibility before the additive replica table is deployed', async () => {
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      neq: () => Promise.resolve({ data: null, error: { code: '42P01', message: 'relation does not exist' } }),
    }
    const events = [event('microsoft', 'occurrence', 'master')]
    await expect(excludeCanonicalReplicaOccurrences({ from: () => chain }, {
      userId: 'user-1', provider: 'microsoft', events,
    })).resolves.toEqual(events)
  })
})
