import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { ensureFreshTokenMock } = vi.hoisted(() => ({ ensureFreshTokenMock: vi.fn() }))
vi.mock('./google', () => ({ ensureFreshToken: ensureFreshTokenMock }))

import { runGmailInboxSync } from './gmailInboxSyncWorker'

// SEC-009: background inbox sync skips non-allowlisted users silently.
describe('runGmailInboxSync inbox beta gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('TC-INBOXBETA-30: skips a non-allowlisted user without touching the DB or Gmail', async () => {
    const supabase = { from: vi.fn() } as any
    const result = await runGmailInboxSync(supabase, 'regular-user', 'conn-1')
    expect(result).toMatchObject({ connectionId: 'conn-1', status: 'success', skipped: 'inbox_beta', error: null, messagesInserted: 0 })
    expect(supabase.from).not.toHaveBeenCalled()
    expect(ensureFreshTokenMock).not.toHaveBeenCalled()
  })

  it('resolves email allowlist entries through the admin API for background callers', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'tester@example.com')
    const single = vi.fn(async () => ({ data: null, error: { message: 'nope' } }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), single }
    const supabase = {
      from: vi.fn(() => chain),
      auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: { email: 'tester@example.com' } } })) } },
    } as any
    const result = await runGmailInboxSync(supabase, 'test-user', 'conn-1')
    expect(result.skipped).toBeUndefined()
    expect(supabase.from).toHaveBeenCalledWith('calendar_integrations')
  })

  it('runs for the allowlisted owner', async () => {
    const single = vi.fn(async () => ({ data: null, error: { message: 'nope' } }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), single }
    const supabase = { from: vi.fn(() => chain) } as any
    const result = await runGmailInboxSync(supabase, '0df3238d-6eb0-4845-a91f-0662fe5ef876', 'conn-1')
    expect(result.skipped).toBeUndefined()
    expect(result.error).toBe('Connection not found')
  })
})
