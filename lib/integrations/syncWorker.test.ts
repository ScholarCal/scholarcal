import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { runCanvasSync } from './syncWorker'

vi.mock('@/lib/integrations/canvas', () => {
  return {
    getCanvasConnection: vi.fn(),
    listCalendars: vi.fn(),
    listEvents: vi.fn(),
    listAssignments: vi.fn(),
  }
})

vi.mock('@/lib/integrations/types', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>
  return {
    ...actual,
    upsertExternalEvents: vi.fn(),
    markStaleEvents: vi.fn(),
  }
})

vi.mock('@/lib/integrations/reconciliation', () => ({
  reconcileUpdatedEvents: vi.fn(async () => ({ markedCount: 0, errors: [] })),
}))
vi.mock('@/lib/planning/studyTriggers', () => ({
  autoPlanStudyBlocksForExternalAssignment: vi.fn(async () => ({ skipped: false, blocks_created: 2 })),
}))
vi.mock('@/lib/planning/canvasAssignmentPlanning', () => ({
  syncCanvasAssignmentTask: vi.fn(async () => ({ task: { id: 'task-1' } })),
}))
vi.mock('@/lib/tasks/lifecycle', () => ({
  cancelTasksForSource: vi.fn(async () => ({ canceled: 0 })),
  ACTIVE_TASK_STATUSES: ['inbox', 'ready', 'scheduled', 'in_progress'],
}))

import {
  getCanvasConnection,
  listCalendars,
  listEvents,
  listAssignments,
} from '@/lib/integrations/canvas'
import { upsertExternalEvents, markStaleEvents } from '@/lib/integrations/types'
import { reconcileUpdatedEvents } from '@/lib/integrations/reconciliation'
import { autoPlanStudyBlocksForExternalAssignment } from '@/lib/planning/studyTriggers'
import { syncCanvasAssignmentTask } from '@/lib/planning/canvasAssignmentPlanning'
import { cancelTasksForSource } from '@/lib/tasks/lifecycle'

const mockedGetCanvasConnection = vi.mocked(getCanvasConnection)
const mockedListCalendars = vi.mocked(listCalendars)
const mockedListEvents = vi.mocked(listEvents)
const mockedListAssignments = vi.mocked(listAssignments)
const mockedUpsertExternalEvents = vi.mocked(upsertExternalEvents)
const mockedMarkStaleEvents = vi.mocked(markStaleEvents)
const mockedReconcileUpdatedEvents = vi.mocked(reconcileUpdatedEvents)
const mockedAutoPlanStudyBlocksForExternalAssignment = vi.mocked(autoPlanStudyBlocksForExternalAssignment)
const mockedSyncCanvasAssignmentTask = vi.mocked(syncCanvasAssignmentTask)
const mockedCancelTasksForSource = vi.mocked(cancelTasksForSource)

type QueryResult<T> = { data: T | null; error: { message: string } | null }

function createQueryBuilder<T>(result: QueryResult<T>) {
  const builder = {
    eq: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    lte: vi.fn(() => builder),
    not: vi.fn(() => builder),
    select: vi.fn(() => builder),
    then: (resolve: (value: QueryResult<T>) => void, reject: (reason?: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  }
  return builder
}

type SupabaseMocks = {
  client: SupabaseClient<Database>
  fromSpy: ReturnType<typeof vi.fn>
  externalCalendarsUpsert: ReturnType<typeof vi.fn>
  calendarIntegrationsUpdate: ReturnType<typeof vi.fn>
  syncRunsInsert: ReturnType<typeof vi.fn>
  syncRunsUpdate: ReturnType<typeof vi.fn>
}

function createSupabaseMock(options: {
  syncRunInsertResult?: QueryResult<{ id: string }>
  externalEventsSelectResult?: QueryResult<Array<{ id: string; provider: string; external_calendar_id: string; external_event_id: string }>>
  userEventInsertResult?: QueryResult<{ id: string }>
  existingExternalIds?: string[]
  linkReadError?: string
}) : SupabaseMocks {
  const syncRunsInsertResult = options.syncRunInsertResult ?? { data: { id: 'sync-1' }, error: null }
  const externalEventsSelectResult = options.externalEventsSelectResult ?? { data: [], error: null }
  const userEventInsertResult = options.userEventInsertResult ?? { data: { id: 'ue-1' }, error: null }

  const calendarIntegrationsUpdate = vi.fn(() => createQueryBuilder({ data: null, error: null }))
  const syncRunsUpdate = vi.fn(() => createQueryBuilder({ data: null, error: null }))

  const syncRunsInsert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => syncRunsInsertResult),
    })),
  }))

  const externalCalendarsUpsert = vi.fn(async () => ({ error: null }))
  const externalEventsSelect = vi.fn(() => createQueryBuilder(externalEventsSelectResult))
  const userEventsInsert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => userEventInsertResult),
    })),
  }))
  const eventLinksInsert = vi.fn(async () => ({ error: null }))
  const auditEventsInsert = vi.fn(async () => ({ error: null }))

  const fromSpy = vi.fn((table: string) => {
    if (table === 'sync_runs') {
      return { insert: syncRunsInsert, update: syncRunsUpdate }
    }
    if (table === 'calendar_integrations') {
      return { update: calendarIntegrationsUpdate, eq: vi.fn(() => createQueryBuilder({ data: null, error: null })) }
    }
    if (table === 'external_calendars') {
      return { upsert: externalCalendarsUpsert }
    }
    if (table === 'external_events') {
      return { select: externalEventsSelect }
    }
    if (table === 'user_events') {
      return { insert: userEventsInsert }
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
      return { insert: eventLinksInsert, select: () => query }
    }
    if (table === 'audit_events') {
      return { insert: auditEventsInsert }
    }
    return {}
  })

  return {
    client: { from: fromSpy } as unknown as SupabaseClient<Database>,
    fromSpy,
    externalCalendarsUpsert,
    calendarIntegrationsUpdate,
    syncRunsInsert,
    syncRunsUpdate,
  }
}

describe('syncWorker.ts', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockedReconcileUpdatedEvents.mockResolvedValue({ markedCount: 0, errors: [] })
    mockedAutoPlanStudyBlocksForExternalAssignment.mockResolvedValue({ skipped: false, blocks_created: 2 } as any)
    mockedSyncCanvasAssignmentTask.mockResolvedValue({ task: { id: 'task-1' } } as any)
  })

  it('TC-SW-01: Returns failed SyncResult when no connection found', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce(null)

    const { client, fromSpy } = createSupabaseMock({})
    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toContain('No active Canvas connection')
    const syncRunsCalled = fromSpy.mock.calls.some((call) => call[0] === 'sync_runs')
    expect(syncRunsCalled).toBe(false)
  })

  it('AST-041 expires a rejected token during course discovery', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1', userId: 'user-1', institutionBaseUrl: 'https://canvas.fau.edu',
      accessToken: 'token', syncCursor: null,
    })
    mockedListCalendars.mockRejectedValueOnce(new Error('CANVAS_AUTH_EXPIRED'))
    const { client, calendarIntegrationsUpdate } = createSupabaseMock({})
    expect((await runCanvasSync(client, 'user-1')).status).toBe('failed')
    expect(calendarIntegrationsUpdate).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'CANVAS_AUTH_EXPIRED' })
  })

  it('TC-SW-02: Marks connection expired on CANVAS_AUTH_EXPIRED', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockRejectedValueOnce(new Error('CANVAS_AUTH_EXPIRED'))
    mockedListAssignments.mockResolvedValueOnce([])

    const { client, calendarIntegrationsUpdate } = createSupabaseMock({})
    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('failed')
    expect(calendarIntegrationsUpdate).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'CANVAS_AUTH_EXPIRED' })
  })

  it('TC-SW-02B: Marks connection expired when assignment fetch returns CANVAS_AUTH_EXPIRED', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockResolvedValueOnce([])
    mockedListAssignments.mockRejectedValueOnce(new Error('CANVAS_AUTH_EXPIRED'))

    const { client, calendarIntegrationsUpdate } = createSupabaseMock({})
    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('failed')
    expect(result.error).toContain('token expired')
    expect(calendarIntegrationsUpdate).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'CANVAS_AUTH_EXPIRED' })
  })

  it('TC-SW-03: Happy path returns success SyncResult', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([42, 43].map(course => ({
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: String(course),
        contextCode: `course_${course}`,
        name: `CS${course}`,
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    })))

    mockedListEvents.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: '1001',
        sourceType: 'event',
        title: 'Lecture',
        description: null,
        location: null,
        startTime: '2026-03-02T14:00:00Z',
        endTime: '2026-03-02T15:00:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'hash1',
      },
    ])

    mockedListAssignments.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: 'assignment_2001',
        sourceType: 'assignment',
        title: 'Problem Set',
        description: null,
        location: null,
        startTime: '2026-03-05T23:59:00Z',
        endTime: '2026-03-06T00:59:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'hash2',
      },
    ])

    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 2, updated: 0, unchanged: 0, updatedExternalIds: [] })
    mockedMarkStaleEvents.mockResolvedValueOnce(0)

    const { client, externalCalendarsUpsert } = createSupabaseMock({
      externalEventsSelectResult: {
        data: [
          { id: 'ext-1', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: '1001' },
          { id: 'ext-2', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: 'assignment_2001' },
        ],
        error: null,
      },
    })

    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('success')
    expect(mockedListEvents.mock.calls[0][1]).toEqual(['course_42', 'course_43'])
    expect(mockedListAssignments.mock.calls[0][1]).toEqual([42, 43])
    expect(externalCalendarsUpsert.mock.calls[0][0][0]).not.toHaveProperty('id')
    expect(result.eventsInserted).toBe(2)
    expect(result.proposedCreated).toBe(2)
    expect(mockedSyncCanvasAssignmentTask).toHaveBeenCalledTimes(1)
    expect(mockedAutoPlanStudyBlocksForExternalAssignment).not.toHaveBeenCalled()
  })

  it('TC-SW-04: sync_run always finalized (try/finally)', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockResolvedValueOnce([])
    mockedListAssignments.mockResolvedValueOnce([])

    mockedUpsertExternalEvents.mockRejectedValueOnce(new Error('boom'))

    const { client, syncRunsUpdate } = createSupabaseMock({})
    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('failed')
    expect(syncRunsUpdate).toHaveBeenCalled()
  })

  it('TC-SW-05: Partial status when one fetch fails', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockRejectedValueOnce(new Error('CANVAS_API_ERROR:500'))

    mockedListAssignments.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: 'assignment_2001',
        sourceType: 'assignment',
        title: 'Problem Set',
        description: null,
        location: null,
        startTime: '2026-03-05T23:59:00Z',
        endTime: '2026-03-06T00:59:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'hash2',
      },
    ])

    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 1, updated: 0, unchanged: 0, updatedExternalIds: [] })
    mockedMarkStaleEvents.mockResolvedValueOnce(0)

    const { client } = createSupabaseMock({
      externalEventsSelectResult: {
        data: [
          { id: 'ext-1', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: 'assignment_2001' },
        ],
        error: null,
      },
    })

    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('partial')
    expect(mockedMarkStaleEvents).not.toHaveBeenCalled()
    expect(result.eventsInserted).toBeGreaterThan(0)
  })

  it('TC-SW-06: Aggregates API fetch errors into partial result', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockRejectedValueOnce(new Error('CANVAS_API_ERROR:500'))
    mockedListAssignments.mockRejectedValueOnce(new Error('CANVAS_API_ERROR:503'))
    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 0, updated: 0, unchanged: 0, updatedExternalIds: [] })

    const { client } = createSupabaseMock({})
    const result = await runCanvasSync(client, 'user-1')

    expect(result.status).toBe('partial')
    expect(result.error).toContain('CANVAS_API_ERROR:500')
    expect(result.error).toContain('CANVAS_API_ERROR:503')
    expect(result.eventsInserted).toBe(0)
  })

  it('TC-SW-08: reconcileUpdatedEvents is called when upsert returns changed IDs', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: '1001',
        sourceType: 'event',
        title: 'Updated Lecture',
        description: null,
        location: null,
        startTime: '2026-03-02T14:00:00Z',
        endTime: '2026-03-02T15:00:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'new-hash',
      },
    ])

    mockedListAssignments.mockResolvedValueOnce([])
    mockedUpsertExternalEvents.mockResolvedValueOnce({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      updatedExternalIds: ['ext-uuid-1'],
    })
    mockedMarkStaleEvents.mockResolvedValueOnce(0)

    const { client } = createSupabaseMock({})
    await runCanvasSync(client, 'user-1')

    expect(mockedReconcileUpdatedEvents).toHaveBeenCalledWith(
      expect.any(Object),
      'user-1',
      ['ext-uuid-1']
    )
  })

  it.each([
    { name: 'new events', existingExternalIds: [], expected: 2 },
    { name: 'existing link skipped', existingExternalIds: ['ext-1'], expected: 1 },
    { name: 'lookup fails closed', linkReadError: 'lookup failed', expected: 0 },
  ])('TC-SW-07 / ACC-PERF-006: $name', async scenario => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })

    mockedListCalendars.mockResolvedValueOnce([
      {
        id: crypto.randomUUID(),
        userId: 'user-1',
        connectionId: 'conn-1',
        externalId: '42',
        contextCode: 'course_42',
        name: 'CS101',
        color: null,
        isPrimary: false,
        isReadOnly: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    mockedListEvents.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: '1001',
        sourceType: 'event',
        title: 'Lecture',
        description: null,
        location: null,
        startTime: '2026-03-02T14:00:00Z',
        endTime: '2026-03-02T15:00:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'hash1',
      },
    ])

    mockedListAssignments.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: 'assignment_2001',
        sourceType: 'assignment',
        title: 'Problem Set',
        description: null,
        location: null,
        startTime: '2026-03-05T23:59:00Z',
        endTime: '2026-03-06T00:59:00Z',
        allDay: false,
        timezone: null,
        status: 'active',
        sourceMetadata: { context_code: 'course_42' },
        contentHash: 'hash2',
      },
    ])

    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 2, updated: 0, unchanged: 0, updatedExternalIds: [] })
    mockedMarkStaleEvents.mockResolvedValueOnce(0)

    const { client } = createSupabaseMock({
      ...scenario,
      externalEventsSelectResult: {
        data: [
          { id: 'ext-1', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: '1001' },
          { id: 'ext-2', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: 'assignment_2001' },
        ],
        error: null,
      },
    })

    const result = await runCanvasSync(client, 'user-1')
    expect(result.proposedCreated).toBe(scenario.expected)
    expect(result.status).toBe(scenario.linkReadError ? 'partial' : 'success')
  })

  it('TC-SW-09: cancels tasks for canvas assignments that went stale', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })
    mockedListCalendars.mockResolvedValueOnce([])
    mockedListEvents.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: '1001',
        sourceType: 'event',
        title: 'Lecture',
        description: null,
        location: null,
        startTime: '2026-07-13T14:00:00Z',
        endTime: '2026-07-13T15:00:00Z',
        allDay: false,
        timezone: 'UTC',
        status: 'active',
        sourceMetadata: {},
        contentHash: 'hash1',
        lastSeenAt: '2026-07-11T12:00:00Z',
        isStale: false,
        createdAt: '2026-07-11T12:00:00Z',
        updatedAt: '2026-07-11T12:00:00Z',
      },
    ])
    mockedListAssignments.mockResolvedValueOnce([])
    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 0, updated: 0, unchanged: 1, updatedExternalIds: [] })
    // two previously-synced assignments left the feed
    mockedMarkStaleEvents.mockResolvedValueOnce(2)

    const { client } = createSupabaseMock({
      externalEventsSelectResult: {
        data: [
          { id: 'ext-9', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: 'assignment_9001' },
          { id: 'ext-10', provider: 'canvas', external_calendar_id: 'course_42', external_event_id: 'assignment_9002' },
        ],
        error: null,
      },
    })

    await runCanvasSync(client, 'user-1')

    expect(mockedCancelTasksForSource).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        sourceType: 'canvas_assignment',
        sourceRefs: ['assignment_9001', 'assignment_9002'],
      }),
    )
  })

  it('TC-SW-10: no stale events → no task cancellation', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })
    mockedListCalendars.mockResolvedValueOnce([])
    mockedListEvents.mockResolvedValueOnce([])
    mockedListAssignments.mockResolvedValueOnce([])
    mockedUpsertExternalEvents.mockResolvedValueOnce({ inserted: 0, updated: 0, unchanged: 0, updatedExternalIds: [] })

    const { client } = createSupabaseMock({})

    await runCanvasSync(client, 'user-1')

    expect(mockedCancelTasksForSource).not.toHaveBeenCalled()
  })

  it('ACC-PLN-003: projects unchanged assignments into tasks without writing study blocks', async () => {
    mockedGetCanvasConnection.mockResolvedValueOnce({
      id: 'conn-1',
      userId: 'user-1',
      institutionBaseUrl: 'https://canvas.test.edu',
      accessToken: 'token',
      syncCursor: null,
    })
    mockedListCalendars.mockResolvedValueOnce([])
    mockedListEvents.mockResolvedValueOnce([])
    mockedListAssignments.mockResolvedValueOnce([
      {
        userId: 'user-1',
        provider: 'canvas',
        externalCalendarId: 'course_42',
        externalEventId: 'assignment_2001',
        sourceType: 'assignment',
        title: 'Problem Set',
        description: null,
        location: null,
        startTime: '2026-08-01T21:00:00.000Z',
        endTime: '2026-08-01T21:00:00.000Z',
        allDay: false,
        timezone: 'UTC',
        status: 'active',
        sourceMetadata: { points_possible: 50 },
        contentHash: 'hash2',
        lastSeenAt: '2026-07-25T14:00:00.000Z',
        isStale: false,
        createdAt: '2026-07-25T14:00:00.000Z',
        updatedAt: '2026-07-25T14:00:00.000Z',
      },
    ])
    mockedUpsertExternalEvents.mockResolvedValueOnce({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      updatedExternalIds: [],
    })
    mockedMarkStaleEvents.mockResolvedValueOnce(0)
    const { client } = createSupabaseMock({
      externalEventsSelectResult: { data: [], error: null },
    })

    await runCanvasSync(client, 'user-1')

    expect(mockedSyncCanvasAssignmentTask).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      normalizedEvent: expect.objectContaining({ externalEventId: 'assignment_2001' }),
    }))
    expect(mockedAutoPlanStudyBlocksForExternalAssignment).not.toHaveBeenCalled()
  })
})
