import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { reconcileUpdatedEvents } from './reconciliation'

type QueryResult<T> = { data: T | null; error: { message: string } | null }

function createSupabaseMock(options: {
  eventLinks?: Array<{ user_event_id: string; external_event_id?: string }>
  linksError?: string | null
  userEvent?: { id: string; status: string } | null
  userEvents?: Array<{ id: string; status: string }>
  userEventError?: string | null
  updateError?: string | null
  auditError?: string | null
  /** Simulates an API max-rows cap below the requested range size. */
  rowCap?: number
}) {
  const {
    eventLinks = [],
    linksError = null,
    userEvent = null,
    userEventError = null,
    updateError = null,
    auditError = null,
    rowCap = Infinity,
  } = options
  const page = <T,>(rows: T[], range: [number, number] | null) =>
    range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + rowCap)) : rows.slice(0, rowCap)
  const userEvents = options.userEvents ?? (userEvent ? [userEvent] : [])

  const userEventsUpdate = vi.fn(() => {
    let ids: string[] = []
    const builder: any = {
      in: vi.fn((_column: string, values: string[]) => {
        ids = values
        return builder
      }),
      eq: vi.fn(() => builder),
      select: vi.fn(() => builder),
      then: (resolve: (v: QueryResult<Array<{ id: string }>>) => void) => {
        if (updateError) return Promise.resolve({ data: null, error: { message: updateError } }).then(resolve)
        // Every guarded row commits; the returned representation is subject
        // to the same API row cap as reads.
        const changed = userEvents.filter((e) => ids.includes(e.id) && e.status === 'confirmed')
        for (const e of changed) e.status = 'needs_review'
        return Promise.resolve({
          data: changed.slice(0, rowCap).map((e) => ({ id: e.id })),
          error: null,
        }).then(resolve)
      },
    }
    return builder
  })

  const auditEventsInsert = vi.fn(async (_rows: unknown) => ({
    error: auditError ? { message: auditError } : null,
  }))

  const from = vi.fn((table: string) => {
    if (table === 'event_links') {
      let range: [number, number] | null = null
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        in: vi.fn(() => builder),
        order: vi.fn(() => builder),
        range: vi.fn((from: number, to: number) => { range = [from, to]; return builder }),
        then: (resolve: (v: QueryResult<typeof eventLinks>) => void) =>
          Promise.resolve({
            data: linksError
              ? null
              : page(eventLinks.map((l) => ({ external_event_id: 'ext-1', ...l })), range),
            error: linksError ? { message: linksError } : null,
          }).then(resolve),
      }
      return builder
    }

    if (table === 'user_events') {
      let range: [number, number] | null = null
      const builder: any = {
        select: vi.fn(() => builder),
        eq: vi.fn(() => builder),
        in: vi.fn(() => builder),
        order: vi.fn(() => builder),
        range: vi.fn((from: number, to: number) => { range = [from, to]; return builder }),
        then: (resolve: (v: QueryResult<typeof userEvents>) => void) =>
          Promise.resolve({
            data: userEventError ? null : page(userEvents, range),
            error: userEventError ? { message: userEventError } : null,
          }).then(resolve),
        update: userEventsUpdate,
      }
      return builder
    }

    if (table === 'audit_events') {
      return { insert: auditEventsInsert }
    }

    return {}
  })

  return {
    supabase: { from } as unknown as SupabaseClient<Database>,
    fromSpy: from,
    userEventsUpdate,
    auditEventsInsert,
  }
}

describe('reconciliation.ts — reconcileUpdatedEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('TC-REC-01: empty updatedExternalIds returns immediately without any DB calls', async () => {
    const { supabase, fromSpy } = createSupabaseMock({})
    const result = await reconcileUpdatedEvents(supabase, 'user-1', [])

    expect(result.markedCount).toBe(0)
    expect(result.errors).toHaveLength(0)
    expect(fromSpy).not.toHaveBeenCalled()
  })

  it('TC-REC-02: external event with no linked user_events — no state change', async () => {
    const { supabase, userEventsUpdate } = createSupabaseMock({
      eventLinks: [],
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(0)
    expect(result.errors).toHaveLength(0)
    expect(userEventsUpdate).not.toHaveBeenCalled()
  })

  it('TC-REC-03: linked user_event is proposed — NOT marked needs_review', async () => {
    const { supabase, userEventsUpdate } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'proposed' },
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(0)
    expect(userEventsUpdate).not.toHaveBeenCalled()
  })

  it('TC-REC-04: linked user_event is tentative — NOT marked needs_review', async () => {
    const { supabase, userEventsUpdate } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'tentative' },
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(0)
    expect(userEventsUpdate).not.toHaveBeenCalled()
  })

  it('TC-REC-05: linked user_event is confirmed — transitioned to needs_review + audit emitted', async () => {
    const { supabase, userEventsUpdate, auditEventsInsert } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'confirmed' },
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(1)
    expect(result.errors).toHaveLength(0)
    expect(userEventsUpdate).toHaveBeenCalledWith({ status: 'needs_review' })
    expect(auditEventsInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        event_type: 'needs_review',
        entity_id: 'ue-1',
        actor_type: 'system',
        payload: expect.objectContaining({
          reason: 'external_event_changed',
          external_event_id: 'ext-1',
        }),
      }),
    ])
  })

  it('TC-REC-06: event_links query error surfaces as error string, continues to next ID', async () => {
    const { supabase } = createSupabaseMock({
      linksError: 'DB connection failed',
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1', 'ext-2'])

    expect(result.markedCount).toBe(0)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[0]).toContain('DB connection failed')
  })

  it('TC-REC-07: update error surfaces as error string, audit is NOT emitted for that event', async () => {
    const { supabase, auditEventsInsert } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'confirmed' },
      updateError: 'update failed',
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(0)
    expect(result.errors[0]).toContain('update failed')
    expect(auditEventsInsert).not.toHaveBeenCalled()
  })

  it('TC-REC-08: duplicate source links for same confirmed event are conflict-safe (single needs_review transition + single audit)', async () => {
    const { supabase, userEventsUpdate, auditEventsInsert } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }, { user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'confirmed' },
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(1)
    expect(result.errors).toHaveLength(0)
    expect(userEventsUpdate).toHaveBeenCalledTimes(1)
    expect(auditEventsInsert).toHaveBeenCalledTimes(1)
  })

  it('TC-REC-09: audit insert error is captured while needs_review transition remains committed', async () => {
    const { supabase, userEventsUpdate, auditEventsInsert } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEvent: { id: 'ue-1', status: 'confirmed' },
      auditError: 'audit write failed',
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('audit write failed')
    expect(userEventsUpdate).toHaveBeenCalledTimes(1)
    expect(auditEventsInsert).toHaveBeenCalledTimes(1)
  })

  it('TC-REC-10: user_event lookup error is reported and skips update/audit for that external event', async () => {
    const { supabase, userEventsUpdate, auditEventsInsert } = createSupabaseMock({
      eventLinks: [{ user_event_id: 'ue-1' }],
      userEventError: 'user_events read failed',
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-1'])

    expect(result.markedCount).toBe(0)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('user_events read failed')
    expect(userEventsUpdate).not.toHaveBeenCalled()
    expect(auditEventsInsert).not.toHaveBeenCalled()
  })

  it('TC-REC-11: many changed external events use a constant number of batched queries', async () => {
    const eventLinks = Array.from({ length: 30 }, (_, i) => ({
      user_event_id: `ue-${i}`,
      external_event_id: `ext-${i}`,
    }))
    const userEvents = eventLinks.map((l, i) => ({
      id: l.user_event_id,
      status: i % 3 === 0 ? 'proposed' : 'confirmed',
    }))
    const { supabase, fromSpy, userEventsUpdate, auditEventsInsert } = createSupabaseMock({
      eventLinks,
      userEvents,
    })

    const result = await reconcileUpdatedEvents(
      supabase,
      'user-1',
      eventLinks.map((l) => l.external_event_id)
    )

    expect(result.markedCount).toBe(20)
    expect(result.errors).toHaveLength(0)
    // event_links lookup (+ empty terminating page), user_events lookup
    // (+ empty terminating page), user_events update, audit insert
    expect(fromSpy).toHaveBeenCalledTimes(6)
    expect(userEventsUpdate).toHaveBeenCalledTimes(1)
    expect(auditEventsInsert).toHaveBeenCalledTimes(1)
    const auditRows = auditEventsInsert.mock.calls[0][0] as Array<{
      entity_id: string
      payload: { external_event_id: string }
    }>
    expect(auditRows).toHaveLength(20)
    expect(auditRows.find((r) => r.entity_id === 'ue-1')?.payload.external_event_id).toBe('ext-1')
  })

  it('TC-REC-12: a user_event linked from several changed externals credits the first one in input order', async () => {
    const { supabase, auditEventsInsert } = createSupabaseMock({
      eventLinks: [
        { user_event_id: 'ue-1', external_event_id: 'ext-b' },
        { user_event_id: 'ue-1', external_event_id: 'ext-a' },
      ],
      userEvent: { id: 'ue-1', status: 'confirmed' },
    })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-a', 'ext-b'])

    expect(result.markedCount).toBe(1)
    expect(auditEventsInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        entity_id: 'ue-1',
        payload: expect.objectContaining({ external_event_id: 'ext-a' }),
      }),
    ])
  })
  it('TC-REC-13: link and user_event reads paginate past an API row cap smaller than the chunk', async () => {
    const eventLinks = Array.from({ length: 7 }, (_, i) => ({
      user_event_id: `ue-${i}`,
      // Several links per external event, as the reviewer flagged.
      external_event_id: `ext-${i % 3}`,
    }))
    const userEvents = eventLinks.map((l) => ({ id: l.user_event_id, status: 'confirmed' }))
    const { supabase, auditEventsInsert } = createSupabaseMock({ eventLinks, userEvents, rowCap: 2 })

    const result = await reconcileUpdatedEvents(supabase, 'user-1', ['ext-0', 'ext-1', 'ext-2'])

    expect(result.errors).toHaveLength(0)
    expect(result.markedCount).toBe(7)
    // The update response is capped too: one audit per committed transition,
    // across however many chunks that takes.
    const auditRows = auditEventsInsert.mock.calls.flatMap(([rows]) => rows as Array<{ entity_id: string }>)
    expect(auditRows.map((r) => r.entity_id).sort()).toEqual(eventLinks.map((l) => l.user_event_id).sort())
    expect(userEvents.every((e) => e.status === 'needs_review')).toBe(true)
  })
})
