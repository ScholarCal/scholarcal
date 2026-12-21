import { describe, expect, it, vi } from 'vitest'
import { upsertExternalEvents, type NormalizedEvent } from './types'

const USER_ONE = '11111111-1111-4111-8111-111111111111'
const USER_TWO = '22222222-2222-4222-8222-222222222222'

function normalizedEvent(userId: string, contentHash: string): NormalizedEvent {
  return {
    userId,
    provider: 'google',
    externalCalendarId: 'shared-class-calendar@example.com',
    externalEventId: 'provider-event-1',
    sourceType: 'event',
    title: 'Shared lecture',
    description: null,
    location: null,
    startTime: '2026-07-14T14:00:00.000Z',
    endTime: '2026-07-14T15:00:00.000Z',
    allDay: false,
    timezone: 'UTC',
    status: 'confirmed',
    sourceMetadata: {},
    contentHash,
    lastSeenAt: '2026-07-14T12:00:00.000Z',
    isStale: false,
    createdAt: '2026-07-14T12:00:00.000Z',
    updatedAt: '2026-07-14T12:00:00.000Z',
  }
}

describe('upsertExternalEvents user-scoped identity', () => {
  it('treats the same provider event as distinct for two users', async () => {
    const chain: any = {}
    chain.select = vi.fn(() => chain)
    chain.or = vi.fn(async () => ({
      data: [{
        id: 'existing-user-one-event',
        user_id: USER_ONE,
        provider: 'google',
        external_calendar_id: 'shared-class-calendar@example.com',
        external_event_id: 'provider-event-1',
        content_hash: 'same-hash',
      }],
      error: null,
    }))
    chain.upsert = vi.fn(async () => ({ error: null }))

    const supabase = { from: vi.fn(() => chain) }
    const result = await upsertExternalEvents(supabase as any, [
      normalizedEvent(USER_ONE, 'same-hash'),
      normalizedEvent(USER_TWO, 'other-hash'),
    ])

    expect(result).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 1,
      updatedExternalIds: [],
    })
    expect(chain.select).toHaveBeenCalledWith(
      'id, user_id, provider, external_calendar_id, external_event_id, content_hash',
    )
    expect(chain.or).toHaveBeenCalledWith(expect.stringContaining(`user_id.eq.${USER_ONE}`))
    expect(chain.or).toHaveBeenCalledWith(expect.stringContaining(`user_id.eq.${USER_TWO}`))
    // New rows and existing rows are upserted separately (existing rows must not
    // carry created_at), so check the union of what was written.
    const upserted = chain.upsert.mock.calls.flatMap((call: unknown[]) => call[0] as Array<{ user_id: string }>)
    expect(upserted.map((row: { user_id: string }) => row.user_id).sort()).toEqual([USER_ONE, USER_TWO])
    for (const call of chain.upsert.mock.calls) {
      expect(call[1]).toEqual({
        onConflict: 'user_id,provider,external_calendar_id,external_event_id',
        ignoreDuplicates: false,
      })
    }
  })
})

it('AST-044 clears stale Canvas events even when the content hash is unchanged', async () => {
  const event = { ...normalizedEvent(USER_ONE, 'same'), provider: 'canvas' as const, externalCalendarId: 'course_1' }
  const db: any = {
    from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    or: async () => ({ data: [{ id: 'id', provider: 'canvas', user_id: USER_ONE, external_calendar_id: 'course_1',
      external_event_id: event.externalEventId, content_hash: 'same', is_stale: true }] }),
    upsert: vi.fn(async () => ({ error: null })),
  }
  await upsertExternalEvents(db, [event])
  expect(db.upsert).toHaveBeenCalledWith([expect.objectContaining({ is_stale: false })], expect.anything())
})
