import { describe, expect, it, vi } from 'vitest'
import { processPendingForAgent } from './processPending'

function supabaseWithPending(messageIds: string[]) {
  return {
    from: (table: string) => {
      if (table !== 'agent_messages') throw new Error(`unexpected ${table}`)
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        order: () =>
          Promise.resolve({
            data: messageIds.map((id) => ({
              id,
              conversation_id: `conv-${id}`,
              from_agent_id: 'a',
              to_agent_id: 'me',
              message_type: 'meeting_proposal',
              payload: {},
              status: 'pending',
              requires_user_confirmation: false,
              created_at: '2026-07-15T00:00:00Z',
            })),
            error: null,
          }),
      }
      return chain
    },
  } as any
}

describe('processPendingForAgent', () => {
  it('TC-PP-01: processes each pending message through the processor', async () => {
    const processor = vi.fn(async (_s: unknown, _a: string, id: string) => ({
      action: 'auto_accepted' as const,
      response: `ok ${id}`,
    }))

    const results = await processPendingForAgent(supabaseWithPending(['m1', 'm2']), 'me', { processor })

    expect(processor).toHaveBeenCalledTimes(2)
    expect(results.map((r) => r.messageId)).toEqual(['m1', 'm2'])
    expect(results[0].action).toBe('auto_accepted')
  })

  it('TC-PP-02: caps processing at the limit', async () => {
    const processor = vi.fn(async () => ({ action: 'auto_accepted' as const }))
    await processPendingForAgent(supabaseWithPending(['m1', 'm2', 'm3']), 'me', { processor, limit: 2 })
    expect(processor).toHaveBeenCalledTimes(2)
  })

  it('TC-PP-03: a failing message does not abort the rest', async () => {
    const processor = vi.fn(async (_s: unknown, _a: string, id: string) => {
      if (id === 'm1') throw new Error('boom')
      return { action: 'counter_proposed' as const }
    })

    const results = await processPendingForAgent(supabaseWithPending(['m1', 'm2']), 'me', { processor })

    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ messageId: 'm1', action: 'error' })
    expect(results[1]).toMatchObject({ messageId: 'm2', action: 'counter_proposed' })
  })

  it('TC-PP-04: no pending messages → empty result, processor never called', async () => {
    const processor = vi.fn()
    const results = await processPendingForAgent(supabaseWithPending([]), 'me', { processor })
    expect(results).toEqual([])
    expect(processor).not.toHaveBeenCalled()
  })
})
