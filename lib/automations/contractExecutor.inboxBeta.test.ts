import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { executeAllowedContract } from './contractExecutor'
import { InboxBetaError, INBOX_BETA_ERROR } from '@/lib/integrations/inboxAccess'

// SEC-009: inbox read/cleanup contracts need restricted Gmail scopes and are
// limited to the inbox beta allowlist; send/draft contracts are not.

function trackingSupabase() {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(async () => ({ data: [], error: null })),
  }
  return { from: vi.fn(() => chain) } as any
}

describe('executeAllowedContract inbox beta gate', () => {
  beforeEach(() => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('TC-INBOXBETA-20: rejects every inbox contract for a non-allowlisted user before touching data', async () => {
    for (const contract of ['inbox.read', 'inbox.classify', 'inbox.clean', 'inbox.archive', 'inbox.delete', 'gmail.read', 'gmail.clean', 'email.reply']) {
      const supabase = trackingSupabase()
      const run = executeAllowedContract(supabase, contract, 'regular-user', { provider: 'google' }, 'key')
      await expect(run, contract).rejects.toBeInstanceOf(InboxBetaError)
      await expect(executeAllowedContract(supabase, contract, 'regular-user', {}, 'key'), contract).rejects.toThrow(INBOX_BETA_ERROR)
      expect(supabase.from, contract).not.toHaveBeenCalled()
    }
  })

  it('lets the allowlisted owner through to the inbox contract', async () => {
    const supabase = trackingSupabase()
    await executeAllowedContract(supabase, 'inbox.read', '0df3238d-6eb0-4845-a91f-0662fe5ef876', {}, 'key').catch(() => undefined)
    expect(supabase.from).toHaveBeenCalledWith('inbox_messages')
  })

  it('keeps email drafting available to non-allowlisted users', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ subject: 'Hi', body: 'Body', to: ['a@example.com'] }) } }],
    }), { status: 200 })))
    const result = await executeAllowedContract(trackingSupabase(), 'email.draft', 'regular-user', { to: ['a@example.com'] }, 'key')
    expect(result).toMatchObject({ draft: { subject: 'Hi' } })
  })
})
