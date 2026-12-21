import { describe, expect, it, vi } from 'vitest'
import { upsertExternalEvents, type NormalizedEvent } from './types'

function makeEvent(id: string, hash: string): NormalizedEvent {
  return {
    provider: 'google',
    userId: 'user-1',
    externalCalendarId: 'cal-1',
    externalEventId: id,
    sourceType: 'calendar',
    title: id,
    description: null,
    location: null,
    startTime: '2026-10-01T10:00:00Z',
    endTime: '2026-10-01T11:00:00Z',
    allDay: false,
    timezone: 'UTC',
    status: 'confirmed',
    sourceMetadata: {},
    contentHash: hash,
    lastSeenAt: '2026-10-01T00:00:00Z',
    isStale: false,
    createdAt: '2026-10-01T00:00:00Z',
  } as unknown as NormalizedEvent
}

function makeClient(existing: Array<Record<string, unknown>>) {
  const upsert = vi.fn().mockResolvedValue({ error: null })
  const client = {
    from: () => ({
      select: () => ({ or: () => Promise.resolve({ data: existing, error: null }) }),
      upsert,
    }),
  }
  return { client: client as any, upsert }
}

describe('upsertExternalEvents created_at handling', () => {
  it('stamps created_at only on new rows so sync can tell what is new', async () => {
    const { client, upsert } = makeClient([
      { id: 'row-1', user_id: 'user-1', provider: 'google', external_calendar_id: 'cal-1', external_event_id: 'old', content_hash: 'same' },
    ])

    const result = await upsertExternalEvents(client, [makeEvent('old', 'same'), makeEvent('fresh', 'h2')])

    expect(result).toMatchObject({ inserted: 1, unchanged: 1, updated: 0 })
    expect(upsert).toHaveBeenCalledTimes(2)
    const [newRows, existingRows] = upsert.mock.calls.map((call) => call[0] as Array<Record<string, unknown>>)
    expect(newRows.map((r) => r.external_event_id)).toEqual(['fresh'])
    expect(newRows[0]).toHaveProperty('created_at')
    expect(existingRows.map((r) => r.external_event_id)).toEqual(['old'])
    expect(existingRows[0]).not.toHaveProperty('created_at')
  })

  it('issues a single upsert when every row already exists', async () => {
    const { client, upsert } = makeClient([
      { id: 'row-1', user_id: 'user-1', provider: 'google', external_calendar_id: 'cal-1', external_event_id: 'old', content_hash: 'changed' },
    ])
    const result = await upsertExternalEvents(client, [makeEvent('old', 'same')])
    expect(result).toMatchObject({ inserted: 0, updated: 1, updatedExternalIds: ['row-1'] })
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls[0][0][0]).not.toHaveProperty('created_at')
  })
})
