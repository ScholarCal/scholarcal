import { describe, expect, it, vi } from 'vitest'
const { resolveGoogleAgentAccess } = vi.hoisted(() => ({ resolveGoogleAgentAccess: vi.fn() }))
vi.mock('@/lib/integrations/googleMcp/access', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/googleMcp/access')>(),
  resolveGoogleAgentAccess,
}))

import { currentAgentFeature } from '@/lib/integrations/googleMcp/origin'
import {
  dispatchDueProviderOperations,
  executeClaimedProviderOperation,
  isRetryableProviderOperationError,
  providerRetryDelayMs,
  type ClaimedProviderOperation,
} from './providerOperationWorker'

const baseOperation: ClaimedProviderOperation = {
  id: 'operation-1', user_id: 'user-1', user_event_id: 'event-1', event_replica_id: null,
  external_calendar_row_id: 'calendar-1', provider: 'google', operation: 'create',
  idempotency_key: 'command:calendar:create:v1', event_version: 1, payload: {}, attempts: 2,
}

function dbWithClaims(operations: ClaimedProviderOperation[]) {
  const eq = vi.fn(() => ({ eq }))
  const update = vi.fn(() => ({ eq }))
  return {
    rpc: vi.fn(async () => ({ data: operations, error: null })),
    from: vi.fn(() => ({ update })),
    update,
  }
}

describe('provider operation retry worker', () => {
  it('claims due work and reports successful execution', async () => {
    const db = dbWithClaims([baseOperation])
    const execute = vi.fn(async () => 'succeeded' as const)
    const result = await dispatchDueProviderOperations({ db, execute, workerId: 'test-worker' })
    expect(result).toMatchObject({ claimed: 1, succeeded: 1, retry: 0, failed: 0 })
    expect(db.rpc).toHaveBeenCalledWith('claim_event_provider_operations', expect.objectContaining({ p_worker_id: 'test-worker' }))
  })

  it('does not switch an unacknowledged MCP create to REST', async () => {
    const db = { from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: table === 'user_events'
            ? { version: 1, status: 'confirmed' }
            : { calendar_integrations: { provider: 'google', status: 'active' } },
        }),
      }
      return chain
    } }
    await expect(executeClaimedProviderOperation(db, {
      ...baseOperation,
      payload: { google_mcp_only: true },
    })).rejects.toThrow('GOOGLE_MCP_CREATE_UNCONFIRMED')
    expect(isRetryableProviderOperationError(new Error('GOOGLE_MCP_CREATE_UNCONFIRMED'))).toBe(false)
  })

  it('retries an agent update under its original origin and denies REST if the grant is lost', async () => {
    const db = { from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        update: () => chain,
        maybeSingle: async () => ({
          data: table === 'user_events'
            ? { version: 1, status: 'confirmed', title: 'Edited' }
            : table === 'event_replicas'
              ? { id: 'replica', external_event_id: 'evt' }
              : { id: 'calendar-1', external_id: 'primary', calendar_integrations: { provider: 'google', status: 'active' } },
        }),
      }
      return chain
    } }
    const updateEvent = vi.fn(async () => ({ htmlLink: '' }))
    const operation = {
      ...baseOperation,
      operation: 'update' as const,
      payload: { google_agent_feature: 'public_api_agent', google_mcp_only: true },
    }
    resolveGoogleAgentAccess.mockImplementationOnce(async () => {
      expect(currentAgentFeature()).toBe('public_api_agent')
      return { via: 'mcp', calendar: { updateEvent } }
    }).mockResolvedValueOnce({ via: 'rest' })
    await expect(executeClaimedProviderOperation(db, operation)).resolves.toBe('succeeded')
    expect(updateEvent).toHaveBeenCalledWith('primary', 'evt', expect.objectContaining({ title: 'Edited' }))
    await expect(executeClaimedProviderOperation(db, operation)).rejects.toThrow('new Google permission')
    expect(updateEvent).toHaveBeenCalledTimes(1)
  })

  it('backs transient errors off and preserves them for retry', async () => {
    const db = dbWithClaims([baseOperation])
    const execute = vi.fn(async () => { throw new Error('GOOGLE_API_ERROR:503') })
    const result = await dispatchDueProviderOperations({ db, execute, now: new Date('2026-07-15T18:00:00Z') })
    expect(result).toMatchObject({ retry: 1, failed: 0 })
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'retry' }))
  })

  it('dead-ends permanent permission errors and honors the attempt cap', async () => {
    expect(isRetryableProviderOperationError(new Error('GOOGLE_WRITE_FORBIDDEN'))).toBe(false)
    expect(providerRetryDelayMs(20)).toBe(3_600_000)
    const db = dbWithClaims([{ ...baseOperation, attempts: 8 }])
    const execute = vi.fn(async () => { throw new Error('GOOGLE_API_ERROR:503') })
    const result = await dispatchDueProviderOperations({ db, execute })
    expect(result).toMatchObject({ retry: 0, failed: 1 })
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  })
})
