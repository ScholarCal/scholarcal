import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/integrations/google', () => ({
  ensureFreshToken: vi.fn(async (_db, connection) => connection),
  getGoogleConnection: vi.fn(async () => ({ access_token: 'google-token' })),
  writeEventToGoogle: vi.fn(),
  updateEventOnGoogle: vi.fn(),
  deleteEventFromGoogle: vi.fn(async () => undefined),
  pollMeetStatus: vi.fn(),
}))
vi.mock('@/lib/integrations/microsoft', () => ({
  ensureFreshToken: vi.fn(async (_db, connection) => connection),
  getMicrosoftConnection: vi.fn(async () => ({ access_token: 'microsoft-token' })),
  writeEventToMicrosoft: vi.fn(),
  updateEventOnMicrosoft: vi.fn(),
  deleteEventFromMicrosoft: vi.fn(async () => undefined),
}))

const { resolveGoogleAgentAccess } = vi.hoisted(() => ({ resolveGoogleAgentAccess: vi.fn() }))
vi.mock('@/lib/integrations/googleMcp/access', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/googleMcp/access')>(),
  resolveGoogleAgentAccess,
}))

import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import { deleteEventFromGoogle } from '@/lib/integrations/google'
import { deleteEventFromMicrosoft } from '@/lib/integrations/microsoft'
import { propagateProviderReplicaMutation } from './providerDestinations'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'

function replicaDb() {
  const calls: Array<{ table: string; action: string; payload?: any }> = []
  const replicas = [
    {
      id: 'google-replica',
      external_calendar_row_id: 'google-calendar-row',
      provider: 'google',
      external_calendar_id: 'primary',
      external_event_id: 'google-event',
      event_version: 2,
      state: 'synced',
      external_calendars: { id: 'google-calendar-row', connection_id: 'google-connection', name: 'Google' },
    },
    {
      id: 'microsoft-replica',
      external_calendar_row_id: 'microsoft-calendar-row',
      provider: 'microsoft',
      external_calendar_id: 'calendar',
      external_event_id: 'microsoft-event',
      event_version: 2,
      state: 'synced',
      external_calendars: { id: 'microsoft-calendar-row', connection_id: 'microsoft-connection', name: 'Outlook' },
    },
  ]
  let operationNumber = 0

  const from = vi.fn((table: string) => {
    let action: 'select' | 'upsert' | 'update' = 'select'
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      upsert: vi.fn((payload: any) => {
        action = 'upsert'
        calls.push({ table, action, payload })
        return chain
      }),
      update: vi.fn((payload: any) => {
        action = 'update'
        calls.push({ table, action, payload })
        return chain
      }),
      single: vi.fn(async () => {
        if (table === 'event_provider_operations' && action === 'upsert') {
          operationNumber += 1
          return { data: { id: `operation-${operationNumber}` }, error: null }
        }
        return { data: null, error: null }
      }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({
        data: table === 'event_replicas' && action === 'select' ? replicas : null,
        error: null,
      }).then(resolve),
    }
    return chain
  })

  return { db: { from } as any, calls }
}

describe('testing report provider cancellation acceptance case', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses Calendar MCP for an agent cancellation and records the grant requirement for retries', async () => {
    const { db, calls } = replicaDb()
    const deleteEvent = vi.fn(async () => undefined)
    resolveGoogleAgentAccess.mockResolvedValue({ via: 'mcp', calendar: { deleteEvent } })
    const result = await runAsAgent('public_api_agent', () => propagateProviderReplicaMutation(db, {
      userId: USER_ID, commandId: 'cancel', operation: 'cancel', timezone: 'UTC',
      event: {
        id: EVENT_ID, title: 'SC day', description: null, status: 'canceled',
        start_time: '2026-12-11T15:00:00Z', end_time: '2026-12-11T16:00:00Z',
      },
    }))
    expect(result[0]).toMatchObject({ provider: 'google', state: 'synced' })
    expect(deleteEvent).toHaveBeenCalledWith('primary', 'google-event')
    expect(deleteEventFromGoogle).not.toHaveBeenCalled()
    expect(calls).toContainEqual(expect.objectContaining({
      table: 'event_provider_operations', action: 'upsert',
      payload: expect.objectContaining({
        payload: expect.objectContaining({ google_agent_feature: 'public_api_agent', google_mcp_only: true }),
      }),
    }))
  })

  it('REPORT-CANCEL-02: deletes both provider events and marks their replicas and mirrors canceled', async () => {
    const { db, calls } = replicaDb()
    const outcomes = await propagateProviderReplicaMutation(db, {
      userId: USER_ID,
      commandId: '33333333-3333-4333-8333-333333333333',
      operation: 'cancel',
      timezone: 'America/Jamaica',
      event: {
        id: EVENT_ID,
        title: 'SC day',
        description: null,
        start_time: '2026-08-21T13:30:00.000Z',
        end_time: '2026-08-21T21:30:00.000Z',
        status: 'canceled',
        all_day: false,
        version: 3,
        recurrence_rule: null,
      },
    })

    expect(deleteEventFromGoogle).toHaveBeenCalledWith(
      expect.objectContaining({ access_token: 'google-token' }),
      'primary',
      'google-event',
    )
    expect(deleteEventFromMicrosoft).toHaveBeenCalledWith(
      expect.objectContaining({ access_token: 'microsoft-token' }),
      'microsoft-event',
    )
    expect(calls.filter((call) => (
      call.table === 'event_replicas'
      && call.action === 'update'
      && call.payload.state === 'deleted'
    ))).toHaveLength(2)
    expect(calls.filter((call) => (
      call.table === 'external_events'
      && call.action === 'update'
      && call.payload.status === 'cancelled'
      && call.payload.is_stale === true
    ))).toHaveLength(2)
    expect(calls.filter((call) => (
      call.table === 'event_provider_operations'
      && call.action === 'update'
      && call.payload.status === 'succeeded'
    ))).toHaveLength(2)
    expect(outcomes).toEqual([
      expect.objectContaining({ provider: 'google', state: 'synced', external_event_id: 'google-event' }),
      expect.objectContaining({ provider: 'microsoft', state: 'synced', external_event_id: 'microsoft-event' }),
    ])
  })
})
