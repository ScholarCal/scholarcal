import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: vi.fn(),
  ensureFreshToken: vi.fn(),
  listCalendars: vi.fn(),
  listEvents: vi.fn(),
  markCancelledEvents: vi.fn(),
}))

vi.mock('@/lib/integrations/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/integrations/types')>()
  return {
    ...actual,
    upsertExternalEvents: vi.fn(async () => ({ inserted: 0, updated: 0, unchanged: 0, updatedExternalIds: [] })),
    markStaleEvents: vi.fn(async () => 0),
  }
})

vi.mock('@/lib/integrations/reconciliation', () => ({
  reconcileUpdatedEvents: vi.fn(async () => ({ markedCount: 0, errors: [] })),
}))

import {
  getGoogleConnection,
  ensureFreshToken,
  listCalendars,
  listEvents,
  markCancelledEvents,
} from '@/lib/integrations/google'
import { markStaleEvents, upsertExternalEvents } from '@/lib/integrations/types'
import { reconcileUpdatedEvents } from '@/lib/integrations/reconciliation'
import { runGoogleSync } from './googleSyncWorker'

const mockedGetGoogleConnection = vi.mocked(getGoogleConnection)
const mockedEnsureFreshToken = vi.mocked(ensureFreshToken)
const mockedListCalendars = vi.mocked(listCalendars)
const mockedListEvents = vi.mocked(listEvents)
const mockedMarkCancelledEvents = vi.mocked(markCancelledEvents)
const mockedUpsertExternalEvents = vi.mocked(upsertExternalEvents)
const mockedMarkStaleEvents = vi.mocked(markStaleEvents)
const mockedReconcileUpdatedEvents = vi.mocked(reconcileUpdatedEvents)

function createSupabaseMock(
  options: {
    connectionUpdateError?: string | null
    existingExternalIds?: string[]
    linkReadError?: string
    auditError?: string
    newExternalRows?: Array<{ id: string; provider: string; external_calendar_id: string; external_event_id: string }>
    insertedUserEvents?: Array<Record<string, unknown>>
    connectionUpdates?: Array<Record<string, unknown>>
    disabledCalendarRows?: Array<{ external_id: string }>
    storedCalendarRows?: Array<{
      external_id: string
      sync_enabled: boolean
      is_write_default: boolean
      use_for_availability: boolean
    }>
    retiredCalendarUpdates?: Array<Record<string, unknown>>
    staledRetiredCalendarIds?: string[]
  } = {}
): SupabaseClient<Database> {
  const {
    connectionUpdateError = null,
    newExternalRows = [],
    insertedUserEvents = [],
    connectionUpdates = [],
    disabledCalendarRows = [],
    storedCalendarRows = [],
    retiredCalendarUpdates = [],
    staledRetiredCalendarIds = [],
  } = options

  const from = vi.fn((table: string) => {
    if (table === 'sync_runs') {
      return {
        insert: vi.fn(() => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => ({ data: { id: 'sync-1' }, error: null })),
          })),
        })),
        update: vi.fn(() => ({
          eq: vi.fn(async () => ({ error: null })),
        })),
      }
    }

    if (table === 'external_calendars') {
      return {
        upsert: vi.fn(async () => ({ error: null })),
        select: vi.fn((columns: string) => ({
          eq: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: columns.includes('sync_enabled') ? storedCalendarRows : disabledCalendarRows,
              error: null,
            })),
          })),
        })),
        update: vi.fn((payload: Record<string, unknown>) => {
          retiredCalendarUpdates.push(payload)
          const chain: any = {
            eq: vi.fn(() => chain),
            in: vi.fn(async () => ({ error: null })),
          }
          return chain
        }),
      }
    }

    if (table === 'external_events') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({
              gte: vi.fn(async () => ({ data: newExternalRows, error: null })),
            })),
          })),
        })),
        update: vi.fn(() => {
          let retiredIds: string[] = []
          const chain: any = {
            eq: vi.fn(() => chain),
            in: vi.fn((_column: string, ids: string[]) => {
              retiredIds = ids
              staledRetiredCalendarIds.push(...ids)
              return chain
            }),
            select: vi.fn(async () => ({
              data: retiredIds.map((id) => ({ id })),
              error: null,
            })),
          }
          return chain
        }),
      }
    }

    if (table === 'calendar_integrations') {
      return {
        update: vi.fn((payload: Record<string, unknown>) => {
          connectionUpdates.push(payload)
          return {
            eq: vi.fn(async () => ({
              error: connectionUpdateError ? { message: connectionUpdateError } : null,
            })),
          }
        }),
      }
    }

    if (table === 'user_events') {
      return {
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertedUserEvents.push(payload)
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: `ue-${insertedUserEvents.length}` }, error: null })),
            })),
          }
        }),
      }
    }

    if (table === 'event_links') {
      let ids: string[] = []
      const query: any = {
        in: (_field: string, values: string[]) => { ids = values; return query },
        order: () => query,
        range: async (start: number, end: number) => ({
          data: (options.existingExternalIds ?? []).filter(id => ids.includes(id))
            .slice(start, end + 1).map(external_event_id => ({ external_event_id })),
          error: options.linkReadError ? { message: options.linkReadError } : null,
        }),
      }
      return {
        insert: vi.fn(async () => ({ error: null })),
        select: vi.fn(() => query),
      }
    }

    if (table === 'audit_events') {
      return {
        insert: vi.fn(async () => ({ error: options.auditError ? { message: options.auditError } : null })),
      }
    }

    return {}
  })

  return { from } as unknown as SupabaseClient<Database>
}

describe('googleSyncWorker.ts', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockedUpsertExternalEvents.mockResolvedValue({ inserted: 0, updated: 0, unchanged: 0, updatedExternalIds: [] })
    mockedMarkStaleEvents.mockResolvedValue(0)
    mockedReconcileUpdatedEvents.mockResolvedValue({ markedCount: 0, errors: [] })
  })

  it('TC-GSW-01: tolerates malformed persisted sync_cursor JSON and falls back to empty cursors for incremental fetch', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{bad-json',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedListEvents).toHaveBeenCalledWith(
      expect.any(Object),
      ['primary'],
      expect.any(Object),
      {}
    )
  })

  it('TC-GSW-01b: maps legacy plain-string sync_cursor to a single discovered calendar for inbound incremental sync', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: 'legacy-token-1',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedListEvents).toHaveBeenCalledWith(
      expect.any(Object),
      ['primary'],
      expect.any(Object),
      { primary: 'legacy-token-1' }
    )
  })

  it('TC-GSW-01c: trims inbound per-calendar sync tokens from persisted JSON and ignores blank token entries', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: '  tok-primary  ', secondary: '   ' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'secondary',
        contextCode: 'secondary',
        name: 'Secondary',
        color: null,
        isPrimary: false,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedListEvents).toHaveBeenCalledWith(
      expect.any(Object),
      ['primary', 'secondary'],
      expect.any(Object),
      { primary: 'tok-primary' }
    )
  })

  it('TC-GSW-01d: preserves existing per-calendar sync token when Google response returns blank token for that calendar', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'persist-me', secondary: 'persist-secondary' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'secondary',
        contextCode: 'secondary',
        name: 'Secondary',
        color: null,
        isPrimary: false,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-primary', secondary: '   ' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(connectionUpdates).toHaveLength(1)
    expect(connectionUpdates[0].sync_cursor).toBe(
      JSON.stringify({ primary: 'next-primary', secondary: 'persist-secondary' })
    )
  })

  it('TC-GSW-01e: prunes persisted sync tokens for calendars no longer returned by Google', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'persist-me', retired: 'remove-me' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-primary' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(connectionUpdates).toHaveLength(1)
    expect(connectionUpdates[0].sync_cursor).toBe(JSON.stringify({ primary: 'next-primary' }))
  })

  it('TC-GSW-01e2: retires stored calendars missing from a successful Google discovery', async () => {
    const retiredCalendarUpdates: Array<Record<string, unknown>> = []
    const staledRetiredCalendarIds: string[] = []
    const supabase = createSupabaseMock({
      storedCalendarRows: [
        {
          external_id: 'primary',
          sync_enabled: true,
          is_write_default: true,
          use_for_availability: true,
        },
        {
          external_id: 'retired-import',
          sync_enabled: true,
          is_write_default: false,
          use_for_availability: true,
        },
      ],
      retiredCalendarUpdates,
      staledRetiredCalendarIds,
    })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: null,
    })
    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: {},
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('success')
    expect(result.eventsStaled).toBe(1)
    expect(retiredCalendarUpdates).toEqual([
      expect.objectContaining({
        sync_enabled: false,
        is_write_default: false,
        use_for_availability: false,
      }),
    ])
    expect(staledRetiredCalendarIds).toEqual(['retired-import'])
  })

  it('TC-GSW-01f: ignores inbound sync tokens for unknown calendars not returned by Google calendar list', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'persist-primary' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-primary', retired: 'should-not-persist' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(connectionUpdates).toHaveLength(1)
    expect(connectionUpdates[0].sync_cursor).toBe(JSON.stringify({ primary: 'next-primary' }))
  })

  it('TC-GSW-01g: ignores malformed array-shaped sync_cursor payloads instead of mapping numeric indexes as calendar IDs', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify(['array-token-should-not-map']),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedListEvents).toHaveBeenCalledWith(
      expect.any(Object),
      ['primary'],
      expect.any(Object),
      {}
    )
  })

  it('TC-GSW-01h: clears stale persisted sync token when incremental fetch returns no replacement cursor (410 fallback path)', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'stale-token' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: {},
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(connectionUpdates).toHaveLength(1)
    expect(connectionUpdates[0].sync_cursor).toBe('{}')
  })

  it('TC-GSW-01i: fails sync and surfaces upstream API error when listEvents throws non-auth Google error', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'token-1' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockRejectedValueOnce(new Error('GOOGLE_API_ERROR:500'))

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toContain('GOOGLE_API_ERROR:500')
  })

  it('TC-GSW-01j: marks sync failed with reconnect guidance when ensureFreshToken reports expired auth before fetch', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toBe('Google token expired — reconnect required')
    expect(mockedListCalendars).not.toHaveBeenCalled()
    expect(mockedListEvents).not.toHaveBeenCalled()
  })

  it('TC-GSW-01k: refreshes and resumes sync when Google rejects a token mid-run', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'token-1' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
      .mockResolvedValueOnce({ events: [], syncCursors: { primary: 'token-2' }, cancelledByCalendar: {} })

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('success')
    expect(mockedListEvents).toHaveBeenCalledTimes(2)
    expect(mockedEnsureFreshToken).toHaveBeenLastCalledWith(supabase, expect.objectContaining({ tokenExpiresAt: null }))
    expect(mockedListEvents.mock.calls[1][3]).toEqual({ primary: 'token-1' })
    expect(connectionUpdates).not.toContainEqual({ status: 'expired' })
  })

  it('TC-GSW-01l: fails sync and short-circuits event fetch when calendar listing throws upstream API error', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'token-1' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockRejectedValueOnce(new Error('GOOGLE_API_ERROR:503'))

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toContain('GOOGLE_API_ERROR:503')
    expect(mockedListEvents).not.toHaveBeenCalled()
  })

  it('TC-GSW-01m: preserves existing inbound sync tokens when Google calendar list is empty', async () => {
    const connectionUpdates: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({ connectionUpdates })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: JSON.stringify({ primary: 'keep-primary-token' }),
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: {},
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(connectionUpdates).toHaveLength(1)
    expect(connectionUpdates[0].sync_cursor).toBe(JSON.stringify({ primary: 'keep-primary-token' }))
  })

  it('TC-GSW-02: marks sync partial (not failed) when connection metadata update errors after successful fetch/upsert', async () => {
    const supabase = createSupabaseMock({ connectionUpdateError: 'calendar_integrations write failed' })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('partial')
    expect(result.error).toContain('Failed to update connection metadata: calendar_integrations write failed')
  })

  it.each([
    { name: 'new confirmed events', existingExternalIds: [], expected: 1, status: 'success' },
    { name: 'already linked events', existingExternalIds: ['ext-1'], expected: 0, status: 'success' },
    { name: 'failed link lookup', linkReadError: 'lookup unavailable', expected: 0, status: 'partial' },
    { name: 'failed audit batch', auditError: 'audit unavailable', expected: 1, status: 'partial' },
  ])('TC-GSW-03 / ACC-PERF-006: $name', async scenario => {
    const insertedUserEvents: Array<Record<string, unknown>> = []
    const supabase = createSupabaseMock({
      ...scenario,
      newExternalRows: [
        { id: 'ext-1', provider: 'google', external_calendar_id: 'primary', external_event_id: 'confirmed-1' },
        { id: 'ext-2', provider: 'google', external_calendar_id: 'primary', external_event_id: 'tentative-1' },
      ],
      insertedUserEvents,
    })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [
        {
          provider: 'google',
          externalCalendarId: 'primary',
          externalEventId: 'confirmed-1',
          sourceType: 'event',
          title: 'Confirmed event',
          description: null,
          location: null,
          startTime: '2026-03-06T14:00:00.000Z',
          endTime: '2026-03-06T15:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'confirmed',
          sourceMetadata: {},
          contentHash: 'hash-1',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
        {
          provider: 'google',
          externalCalendarId: 'primary',
          externalEventId: 'tentative-1',
          sourceType: 'event',
          title: 'Tentative event',
          description: null,
          location: null,
          startTime: '2026-03-06T16:00:00.000Z',
          endTime: '2026-03-06T17:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'tentative',
          sourceMetadata: {},
          contentHash: 'hash-2',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
      ],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe(scenario.status)
    expect(result.proposedCreated).toBe(scenario.expected)
    expect(insertedUserEvents).toHaveLength(scenario.expected)
    if (scenario.expected) expect(insertedUserEvents[0].title).toBe('Confirmed event')
    if (scenario.linkReadError) expect(result.error).toContain(scenario.linkReadError)
    if (scenario.auditError) expect(result.error).toContain(scenario.auditError)
  })

  it('TC-GSW-04: scopes full-sync stale marking to the current Google calendar', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'secondary',
        contextCode: 'secondary',
        name: 'Secondary',
        color: null,
        isPrimary: false,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [
        {
          provider: 'google',
          externalCalendarId: 'primary',
          externalEventId: 'confirmed-1',
          sourceType: 'event',
          title: 'Primary event',
          description: null,
          location: null,
          startTime: '2026-03-06T14:00:00.000Z',
          endTime: '2026-03-06T15:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'confirmed',
          sourceMetadata: {},
          contentHash: 'hash-1',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
        {
          provider: 'google',
          externalCalendarId: 'secondary',
          externalEventId: 'confirmed-2',
          sourceType: 'event',
          title: 'Secondary event',
          description: null,
          location: null,
          startTime: '2026-03-06T16:00:00.000Z',
          endTime: '2026-03-06T17:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'confirmed',
          sourceMetadata: {},
          contentHash: 'hash-2',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
      ],
      syncCursors: {
        primary: 'next-token-1',
        secondary: 'next-token-2',
      },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedMarkStaleEvents).toHaveBeenCalledTimes(2)
    expect(mockedMarkStaleEvents).toHaveBeenNthCalledWith(
      1,
      supabase,
      'user-1',
      'google',
      ['confirmed-1'],
      expect.any(Date),
      expect.any(Date),
      'primary'
    )
    expect(mockedMarkStaleEvents).toHaveBeenNthCalledWith(
      2,
      supabase,
      'user-1',
      'google',
      ['confirmed-2'],
      expect.any(Date),
      expect.any(Date),
      'secondary'
    )
  })

  it('TC-GSW-05: marks sync partial when reconciliation returns errors after updated external events', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [
        {
          provider: 'google',
          externalCalendarId: 'primary',
          externalEventId: 'confirmed-1',
          sourceType: 'event',
          title: 'Confirmed event',
          description: null,
          location: null,
          startTime: '2026-03-06T14:00:00.000Z',
          endTime: '2026-03-06T15:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'confirmed',
          sourceMetadata: {},
          contentHash: 'hash-1',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
      ],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)
    mockedUpsertExternalEvents.mockResolvedValueOnce({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      updatedExternalIds: ['ext-1'],
    })
    mockedReconcileUpdatedEvents.mockResolvedValueOnce({
      markedCount: 0,
      errors: ['reconcile transition failed for ext-1'],
    })

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('partial')
    expect(result.error).toContain('reconcile transition failed for ext-1')
    expect(mockedReconcileUpdatedEvents).toHaveBeenCalledWith(supabase, 'user-1', ['ext-1'])
  })

  it('TC-GSW-06: fails sync and surfaces reconciliation exception when transition step throws unexpectedly', async () => {
    const supabase = createSupabaseMock()

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: '{}',
    })

    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [
        {
          provider: 'google',
          externalCalendarId: 'primary',
          externalEventId: 'confirmed-1',
          sourceType: 'event',
          title: 'Confirmed event',
          description: null,
          location: null,
          startTime: '2026-03-06T14:00:00.000Z',
          endTime: '2026-03-06T15:00:00.000Z',
          allDay: false,
          timezone: 'UTC',
          status: 'confirmed',
          sourceMetadata: {},
          contentHash: 'hash-1',
          lastSeenAt: '2026-03-06T13:00:00.000Z',
          isStale: false,
          userId: 'user-1',
          createdAt: '2026-03-06T13:00:00.000Z',
          updatedAt: '2026-03-06T13:00:00.000Z',
        },
      ],
      syncCursors: { primary: 'next-token-1' },
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)
    mockedUpsertExternalEvents.mockResolvedValueOnce({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      updatedExternalIds: ['ext-1'],
    })
    mockedReconcileUpdatedEvents.mockRejectedValueOnce(new Error('reconcile service unavailable'))

    const result = await runGoogleSync(supabase, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toContain('reconcile service unavailable')
  })

  it('TC-GSW-09: excludes calendars with sync_enabled=false from event sync', async () => {
    const supabase = createSupabaseMock({
      disabledCalendarRows: [{ external_id: 'en.usa#holiday@group.v.calendar.google.com' }],
    })

    mockedGetGoogleConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: null,
    })
    mockedEnsureFreshToken.mockImplementation(async (_supabase, connection) => connection)
    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'primary',
        contextCode: 'primary',
        name: 'Primary',
        color: null,
        isPrimary: true,
        isReadOnly: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: 'en.usa#holiday@group.v.calendar.google.com',
        contextCode: 'holidays',
        name: 'Holidays in United States',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])
    mockedListEvents.mockResolvedValueOnce({
      events: [],
      syncCursors: {},
      cancelledByCalendar: {},
    })
    mockedMarkCancelledEvents.mockResolvedValue(0)

    await runGoogleSync(supabase, 'user-1')

    expect(mockedListEvents).toHaveBeenCalledWith(
      expect.any(Object),
      ['primary'],
      expect.any(Object),
      {}
    )
  })
})
