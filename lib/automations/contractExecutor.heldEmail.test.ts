import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeAllowedContract } from './contractExecutor'

vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: async () => 'pro' }))
vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: async () => ({ accessToken: 'test' }),
  ensureFreshToken: async () => ({ accessToken: 'test' }),
}))
vi.mock(import('@/lib/integrations/inboxAccess'), async (importOriginal) => ({
  ...await importOriginal(),
  canUserIdUseGmailInbox: async () => true,
}))
vi.mock('@/lib/workflows/executors', () => ({
  executeSendEmail: async () => ({ status: 'completed', result: { held: true, held_email_id: 'held-1' } }),
}))

describe('held automation mail receipts', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('reports the held Gmail send without adding it to the sent total', async () => {
    const count = {
      select: () => count,
      eq: vi.fn(() => count),
      or: vi.fn(() => count),
      gte: async () => ({ count: 2 }),
    }
    const integration = {
      select: () => integration,
      eq: () => integration,
      maybeSingle: async () => ({ data: { scopes: ['https://www.googleapis.com/auth/gmail.send'] } }),
    }
    const db = { from: (table: string) => table === 'automation_run_steps' ? count : integration }
    await expect(executeAllowedContract(db as never, 'gmail.send', 'owner', {
      to: ['guest@example.com'], subject: 'Hello', body: 'Hi there',
    }, 'send-1')).resolves.toMatchObject({ held: true, sent_today: 2 })
    expect(count.eq).toHaveBeenCalledWith('contract_type', 'gmail.send')
    expect(count.or).toHaveBeenCalledWith('result->>held.is.null,result->>held.neq.true')
  })

  it('reports a held automation reply as drafted and unsent', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{ message: { content: JSON.stringify({ subject: 'Re: Hello', body: 'Hi there' }) } }],
    })))
    const inbox = {
      select: () => inbox,
      eq: () => inbox,
      in: () => inbox,
      limit: async () => ({ data: [{ id: 'm1', from_email: 'guest@example.com', provider: 'google' }] }),
    }
    const db = {
      from: () => inbox,
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'owner@example.com' } } }) } },
    }
    await expect(executeAllowedContract(db as never, 'email.reply', 'owner', {
      message_ids: ['m1'], send: true,
    }, 'reply-1')).resolves.toMatchObject({
      drafted_count: 1, sent_count: 0,
      drafts: [{ sent: false, send_result: { held: true, held_email_id: 'held-1' } }],
    })
  })
})
