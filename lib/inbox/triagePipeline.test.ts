import { describe, it, expect, vi, beforeEach } from 'vitest'
import { runTriagePipeline } from './triagePipeline'

// ── Supabase mock ──────────────────────────────────────────────────────────

function makeChain(terminal: () => any) {
  const c: any = {}
  const methods = ['select', 'eq', 'is', 'order', 'update', 'insert', 'gte', 'lte', 'lt', 'ilike']
  for (const m of methods) c[m] = vi.fn().mockReturnValue(c)
  c.limit = terminal
  c.single = terminal
  return c
}

function createMockSupabase(options: {
  messages?: Record<string, unknown>[]
  contacts?: { email: string }[]
  frequentSenders?: { from_email: string }[]
  updateError?: boolean
}) {
  let inboxCallCount = 0

  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'inbox_messages') {
        inboxCallCount++
        if (inboxCallCount === 1) {
          return makeChain(vi.fn().mockResolvedValue({ data: options.messages ?? [], error: null }))
        }
        if (inboxCallCount === 2) {
          return makeChain(vi.fn().mockResolvedValue({ data: options.frequentSenders ?? [], error: null }))
        }
        // Update calls
        const c: any = {}
        c.update = vi.fn().mockReturnValue(c)
        c.eq = vi.fn().mockResolvedValue({
          error: options.updateError ? { message: 'update failed' } : null,
        })
        return c
      }
      if (table === 'contacts') {
        const c: any = {}
        c.select = vi.fn().mockReturnValue(c)
        c.eq = vi.fn().mockResolvedValue({ data: options.contacts ?? [], error: null })
        return c
      }
      const c: any = {}
      c.select = vi.fn().mockReturnValue(c)
      c.eq = vi.fn().mockResolvedValue({ data: [], error: null })
      return c
    }),
  }

  return supabase
}

beforeEach(() => vi.clearAllMocks())

describe('runTriagePipeline', () => {
  it('TC-TP-01: returns zero counts when no untriaged messages', async () => {
    const supabase = createMockSupabase({ messages: [] })
    const result = await runTriagePipeline(supabase, 'user-1')

    expect(result.processed).toBe(0)
    expect(result.tier1Classified).toBe(0)
    expect(result.tier2Classified).toBe(0)
    expect(result.summarized).toBe(0)
    expect(result.errors).toBe(0)
  })

  it('TC-TP-02: tier1 classifies newsletter emails', async () => {
    const supabase = createMockSupabase({
      messages: [{
        id: 'msg-1',
        from_email: 'noreply@newsletter.com',
        from_name: 'Newsletter',
        subject: 'Weekly digest - unsubscribe',
        snippet: 'This week in tech...',
        body_preview: 'This week in tech...',
        labels: [],
        has_attachments: false,
        importance: 'normal',
      }],
    })

    const result = await runTriagePipeline(supabase, 'user-1')

    expect(result.processed).toBe(1)
    expect(result.tier1Classified).toBe(1)
    expect(result.tier2Classified).toBe(0)
  })

  it('TC-TP-03: tier2 LLM called when tier1 returns null', async () => {
    const llmFn = vi.fn().mockResolvedValue(JSON.stringify({
      category: 'informational',
      priorityScore: 0.6,
      suggestedAction: 'reply',
      reasoning: 'Personal message from friend',
    }))

    const supabase = createMockSupabase({
      messages: [{
        id: 'msg-2',
        from_email: 'friend@example.com',
        from_name: 'Friend',
        subject: 'Dinner plans?',
        snippet: 'Want to grab dinner this weekend?',
        body_preview: 'Hey, want to grab dinner this weekend?',
        labels: [],
        has_attachments: false,
        importance: 'normal',
      }],
    })

    const result = await runTriagePipeline(supabase, 'user-1', { llmFn })

    expect(result.tier2Classified).toBe(1)
    expect(llmFn).toHaveBeenCalled()
  })

  it('TC-TP-04: respects llmBudget limit', async () => {
    const llmFn = vi.fn().mockResolvedValue(JSON.stringify({
      category: 'informational',
      priorityScore: 0.4,
      suggestedAction: 'review',
      reasoning: 'test',
    }))

    const msgs = Array.from({ length: 5 }, (_, i) => ({
      id: `msg-${i}`,
      from_email: `user${i}@example.com`,
      from_name: `User ${i}`,
      subject: `Message ${i}`,
      snippet: 'Content',
      body_preview: 'Content',
      labels: [],
      has_attachments: false,
      importance: 'normal',
    }))

    const supabase = createMockSupabase({ messages: msgs })

    await runTriagePipeline(supabase, 'user-1', { llmFn, llmBudget: 2 })

    // LLM called at most llmBudget times (for classification + summarization combined)
    expect(llmFn.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('TC-TP-05: default classification when no llmFn provided', async () => {
    const supabase = createMockSupabase({
      messages: [{
        id: 'msg-3',
        from_email: 'someone@random.com',
        from_name: 'Someone',
        subject: 'Ambiguous subject',
        snippet: 'Some content',
        body_preview: 'Some body content',
        labels: [],
        has_attachments: false,
        importance: 'normal',
      }],
    })

    const result = await runTriagePipeline(supabase, 'user-1')

    // Should still process — either tier1 classifies or default is applied
    expect(result.processed).toBe(1)
  })

  it('TC-TP-06: update errors increment error count', async () => {
    const supabase = createMockSupabase({
      messages: [{
        id: 'msg-4',
        from_email: 'noreply@updates.com',
        from_name: 'Updates',
        subject: 'Unsubscribe from this newsletter',
        snippet: 'Click to unsubscribe',
        body_preview: 'Click to unsubscribe',
        labels: [],
        has_attachments: false,
        importance: 'normal',
      }],
      updateError: true,
    })

    const result = await runTriagePipeline(supabase, 'user-1')

    expect(result.errors).toBe(1)
    expect(result.processed).toBe(0)
  })

  it('TC-TP-07: handles empty contacts table gracefully', async () => {
    const supabase = createMockSupabase({
      messages: [{
        id: 'msg-5',
        from_email: 'test@example.com',
        from_name: 'Test',
        subject: 'Unsubscribe newsletter digest',
        snippet: 'Weekly digest',
        body_preview: 'Weekly digest content',
        labels: [],
        has_attachments: false,
        importance: 'normal',
      }],
      contacts: [],
    })

    const result = await runTriagePipeline(supabase, 'user-1')

    expect(result.processed).toBe(1)
  })
})
