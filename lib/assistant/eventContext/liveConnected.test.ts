import { expect, it, vi } from 'vitest'
import { createConnectedReader } from './liveConnected'

const mocks = vi.hoisted(() => ({ google: vi.fn(), microsoft: vi.fn(), refresh: vi.fn(async (_db, c) => c) }))
vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: async () => ({ id: 'g' }), ensureFreshToken: mocks.refresh, listEvents: mocks.google,
}))
vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: async () => ({ id: 'm' }), ensureFreshToken: mocks.refresh, listEvents: mocks.microsoft,
}))

it('AST-038 reads distant enabled calendars live, excluding canceled and mirrored rows, and reports partial failure', async () => {
  const span = { startIso: '2030-02-01T00:00:00.000Z', endIso: '2030-02-02T00:00:00.000Z' }
  const event = { provider: 'google', externalCalendarId: 'cal', title: 'Exam', startTime: span.startIso, endTime: span.endIso }
  mocks.google.mockResolvedValue({ events: [{ ...event, externalEventId: '1' }, { ...event, externalEventId: '2' },
    { ...event, externalEventId: '3', status: 'cancelled' }, { ...event, externalEventId: 'linked' }] })
  mocks.microsoft.mockRejectedValue(new Error('offline'))
  const db = { from(table: string) {
    let data: Record<string, unknown>[] = table === 'external_calendars' ? ['google', 'microsoft'].map(provider => ({
      connection_id: provider[0], external_id: 'cal', calendar_integrations: { provider, status: 'active' },
    })) : table === 'event_replicas' ? [{ external_event_id: '2', external_calendar_id: 'cal' }] : table === 'event_links' ? [{ external_event_id: 'stored' }] : []
    const q: any = { select: () => q, eq: (field: string, value: unknown) => {
      if (field === 'user_id') expect(value).toBe('owner')
      return q
    }, neq: () => q, or: (filter: string) => {
      expect(filter).toBe('status.is.null,status.not.in.(canceled,cancelled)')
      return q
    }, in: (field: string, ids: string[]) => {
      if (table === 'external_events' && field === 'external_event_id' && ids.includes('linked')) {
        data = [{ id: 'stored', external_event_id: 'linked', external_calendar_id: 'cal' }]
      }
      return q
    }, lt: () => q, gt: () => q,
      order: () => q, range: () => q, then: (resolve: any) => resolve({ data, error: null }) }
    return q
  } }
  const report = vi.fn()
  const reader = createConnectedReader(db as any, 'owner', 'UTC', new Date('2026-12-19'), report)
  await reader.overlapping({ startIso: '2026-12-20T00:00:00Z', endIso: '2026-12-21T00:00:00Z' }, Infinity)
  expect(mocks.google).not.toHaveBeenCalled()
  const rows = await reader.overlapping(span, Infinity)
  expect(rows).toMatchObject([{ title: 'Exam', source: 'google', view_only: true }])
  expect(mocks.refresh).toHaveBeenCalledTimes(2)
  expect(mocks.microsoft).toHaveBeenCalled()
  expect(report).toHaveBeenCalledWith('microsoft')
  mocks.microsoft.mockResolvedValue({ errors: [], events: [{ ...event, provider: 'microsoft', externalEventId: '4', title: 'Outlook' }] })
  const complete = await reader.overlapping(span, Infinity)
  expect(complete.map(row => row.title)).toEqual(['Exam', 'Outlook'])
  await reader.overlapping(span, Infinity)
  expect(await reader.overlapping(span, 1, { live: true })).toHaveLength(1)
  expect(mocks.microsoft).toHaveBeenCalledTimes(2)
  expect(mocks.google.mock.calls[0][4]).toBe(true)
  expect(mocks.microsoft.mock.calls[0][4]).toBe(true)
})
