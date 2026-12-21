import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventSaveError, updateCalendarEvent } from './eventSave'

afterEach(() => vi.unstubAllGlobals())

describe('event saving', () => {
  it('rejects a scheduling conflict with details for an explicit override', async () => {
    const conflict = { title: 'COP session', start_time: '2026-09-19T20:00:00Z', end_time: '2026-09-19T22:00:00Z' }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 'SCHEDULE_CONFLICT', requires_override: true, error: 'Time overlaps', conflicts: [conflict] }, { status: 409 })))
    await expect(updateCalendarEvent('event-1', {})).rejects.toMatchObject({ canOverride: true, conflicts: [conflict], message: 'Time overlaps' })
  })

  it('only overrides when explicitly requested and keeps other failures blocking', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ success: true }))
    vi.stubGlobal('fetch', fetch)
    await updateCalendarEvent('event-1', { title: 'COP', availability_override: true })
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ id: 'event-1', availability_override: true })
    expect(new EventSaveError({ code: 'EVENT_VERSION_CONFLICT', error: 'Reload and retry' }, 409).canOverride).toBe(false)
  })
})
