import { describe, expect, it } from 'vitest'
import { resolveWritableCalendarDestination } from './destination'

function dbWithCalendars(options?: {
  owned?: Array<Record<string, unknown>>
  memberships?: Array<Record<string, unknown>>
}) {
  return {
    from(table: string) {
      if (table === 'shared_calendars') {
        return {
          select: () => ({
            eq: async () => ({ data: options?.owned ?? [], error: null }),
          }),
        }
      }
      if (table === 'shared_calendar_members') {
        return {
          select: () => ({
            eq: () => ({
              not: async () => ({ data: options?.memberships ?? [], error: null }),
            }),
          }),
        }
      }
      throw new Error(`Unexpected table ${table}`)
    },
  }
}

describe('resolveWritableCalendarDestination', () => {
  it('resolves Personal without consulting shared-calendar visibility', async () => {
    const db = { from: () => { throw new Error('must not query') } }
    await expect(resolveWritableCalendarDestination(db, 'user-1', 'personal')).resolves.toEqual({
      ok: true,
      destination: {
        kind: 'personal',
        id: 'personal',
        name: 'Personal',
        sharedCalendarId: null,
        role: null,
      },
    })
  })

  it('resolves a writable shared calendar with its stable id and name', async () => {
    const db = dbWithCalendars({
      owned: [{ id: 'shared-1', name: 'Hanna and Ethan', color: '#123456', description: null }],
    })

    await expect(resolveWritableCalendarDestination(db, 'user-1', 'shared-1')).resolves.toEqual({
      ok: true,
      destination: {
        kind: 'shared',
        id: 'shared-1',
        name: 'Hanna and Ethan',
        sharedCalendarId: 'shared-1',
        role: 'owner',
      },
    })
  })

  it('rejects view-only shared calendars', async () => {
    const db = dbWithCalendars({
      memberships: [{
        role: 'viewer',
        accepted_at: '2026-08-03T00:00:00.000Z',
        shared_calendars: { id: 'shared-1', name: 'Read only', color: '#123456', description: null },
      }],
    })

    await expect(resolveWritableCalendarDestination(db, 'user-1', 'shared-1')).resolves.toMatchObject({
      ok: false,
      code: 'SHARED_CALENDAR_READ_ONLY',
    })
  })
})
