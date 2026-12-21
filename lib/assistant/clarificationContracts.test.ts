import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createClarificationContract,
  expirePendingClarificationContracts,
  getLatestPendingClarificationContract,
  resolveClarificationContract,
} from './clarificationContracts'

function makeDbMock() {
  const insertSingle = vi.fn(async () => ({
    data: {
      id: 'contract-1',
      user_id: 'user-1',
      session_id: 'session-1',
      contract_type: 'study_blocks_duration',
      status: 'pending',
      prompt: 'How long should each block be?',
      payload: { action: 'study_blocks', block_count: 2, subjects: ['math homework'] },
      resolution: null,
      source: 'assistant.schedule',
      expires_at: null,
      resolved_at: null,
      created_at: '2026-03-16T00:00:00.000Z',
      updated_at: '2026-03-16T00:00:00.000Z',
    },
    error: null,
  }))

  const selectLimit = vi.fn(async () => ({
    data: [
      {
        id: 'contract-1',
        user_id: 'user-1',
        session_id: 'session-1',
        contract_type: 'study_blocks_duration',
        status: 'pending',
        prompt: 'How long should each block be?',
        payload: { action: 'study_blocks', block_count: 2, subjects: ['math homework'] },
        resolution: null,
        source: 'assistant.schedule',
        expires_at: null,
        resolved_at: null,
        created_at: '2026-03-16T00:00:00.000Z',
        updated_at: '2026-03-16T00:00:00.000Z',
      },
    ],
    error: null,
  }))

  const updateSelectSingle = vi.fn(async () => ({
    data: {
      id: 'contract-1',
      status: 'resolved',
      resolution: { duration_minutes: 60 },
    },
    error: null,
  }))

  const updateChain: any = {
    eq: vi.fn(() => updateChain),
    select: vi.fn(() => ({ single: updateSelectSingle })),
  }

  const expireUpdateChain: any = {
    eq: vi.fn(() => expireUpdateChain),
  }

  const selectChain: any = {
    eq: vi.fn(() => selectChain),
    or: vi.fn(() => selectChain),
    order: vi.fn(() => selectChain),
    limit: selectLimit,
  }

  return {
    from: vi.fn((table: string) => {
      if (table !== 'assistant_clarification_contracts') return {}
      return {
        select: vi.fn(() => selectChain),
        insert: vi.fn(() => ({
          select: vi.fn(() => ({ single: insertSingle })),
        })),
        update: vi.fn((payload: Record<string, unknown>) => {
          if (payload.status === 'resolved') return updateChain
          return expireUpdateChain
        }),
      }
    }),
  }
}

describe('clarificationContracts helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads the latest pending clarification contract for a session', async () => {
    const db = makeDbMock()
    const result = await getLatestPendingClarificationContract(db as any, 'user-1', 'session-1')
    expect(result?.id).toBe('contract-1')
    expect(result?.contract_type).toBe('study_blocks_duration')
  })

  it('expires pending contracts before creating a new one', async () => {
    const db = makeDbMock()
    const result = await createClarificationContract(db as any, {
      userId: 'user-1',
      sessionId: 'session-1',
      contractType: 'study_blocks_duration',
      prompt: 'How long should each block be?',
      payload: { action: 'study_blocks', block_count: 2, subjects: ['math homework'] },
    })

    expect(result.id).toBe('contract-1')
    expect(db.from).toHaveBeenCalledWith('assistant_clarification_contracts')
  })

  it('resolves a clarification contract with explicit resolution data', async () => {
    const db = makeDbMock()
    const result = await resolveClarificationContract(db as any, 'contract-1', { duration_minutes: 60 })
    expect(result.status).toBe('resolved')
    expect(result.resolution).toEqual({ duration_minutes: 60 })
  })

  it('can expire all pending contracts for a session', async () => {
    const db = makeDbMock()
    await expect(
      expirePendingClarificationContracts(db as any, 'user-1', 'session-1', 'study_blocks_duration'),
    ).resolves.toBeUndefined()
  })
})
