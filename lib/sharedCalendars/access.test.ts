import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canWriteToSharedCalendar,
  getAccessibleEventForUser,
  listAccessibleSharedCalendars,
} from './access'

function createDbMock(options?: {
  ownedCalendars?: Array<Record<string, unknown>>
  membershipCalendars?: Array<Record<string, unknown>>
  event?: Record<string, unknown> | null
}) {
  const {
    ownedCalendars = [],
    membershipCalendars = [],
    event = null,
  } = options ?? {}

  return {
    from: vi.fn((table: string) => {
      if (table === 'shared_calendars') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({ data: ownedCalendars, error: null })),
          })),
        }
      }

      if (table === 'shared_calendar_members') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              not: vi.fn(async () => ({ data: membershipCalendars, error: null })),
            })),
          })),
        }
      }

      if (table === 'user_events') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: event, error: null })),
            })),
          })),
        }
      }

      return {}
    }),
  }
}

describe('shared calendar access helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('merges owned and accepted membership calendars into accessible calendars', async () => {
    const db = createDbMock({
      ownedCalendars: [
        { id: 'owned-1', name: 'Owned', color: '#111111', description: null },
      ],
      membershipCalendars: [
        {
          role: 'viewer',
          accepted_at: '2026-03-16T00:00:00.000Z',
          shared_calendars: { id: 'shared-1', name: 'Shared', color: '#222222', description: null },
        },
      ],
    })

    const result = await listAccessibleSharedCalendars(db, 'user-1')
    expect(result).toEqual([
      { id: 'owned-1', name: 'Owned', color: '#111111', description: null, role: 'owner' },
      { id: 'shared-1', name: 'Shared', color: '#222222', description: null, role: 'viewer' },
    ])
  })

  it('allows owner/editor writes and blocks viewer writes', async () => {
    const editorDb = createDbMock({
      membershipCalendars: [
        {
          role: 'editor',
          accepted_at: '2026-03-16T00:00:00.000Z',
          shared_calendars: { id: 'shared-1', name: 'Shared', color: '#222222', description: null },
        },
      ],
    })
    const viewerDb = createDbMock({
      membershipCalendars: [
        {
          role: 'viewer',
          accepted_at: '2026-03-16T00:00:00.000Z',
          shared_calendars: { id: 'shared-1', name: 'Shared', color: '#222222', description: null },
        },
      ],
    })

    await expect(canWriteToSharedCalendar(editorDb, 'user-1', 'shared-1')).resolves.toEqual({
      allowed: true,
      role: 'editor',
    })
    await expect(canWriteToSharedCalendar(viewerDb, 'user-1', 'shared-1')).resolves.toEqual({
      allowed: false,
      role: 'viewer',
    })
  })

  it('marks shared viewer events as readable but not writable', async () => {
    const db = createDbMock({
      membershipCalendars: [
        {
          role: 'viewer',
          accepted_at: '2026-03-16T00:00:00.000Z',
          shared_calendars: { id: 'shared-1', name: 'Shared', color: '#222222', description: null },
        },
      ],
      event: {
        id: 'event-1',
        user_id: 'owner-1',
        shared_calendar_id: 'shared-1',
        status: 'confirmed',
      },
    })

    const result = await getAccessibleEventForUser(db, 'viewer-1', 'event-1')
    expect(result.event?.id).toBe('event-1')
    expect(result.canRead).toBe(true)
    expect(result.canWrite).toBe(false)
    expect(result.role).toBe('viewer')
  })
})
