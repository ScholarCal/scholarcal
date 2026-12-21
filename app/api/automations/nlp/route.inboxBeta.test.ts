import { beforeEach, describe, expect, it, vi } from 'vitest'

// SEC-009: inbox cleanup automations are limited to the inbox beta allowlist;
// email sending/drafting automations stay available to everyone.
const { userRef, fromMock } = vi.hoisted(() => ({
  userRef: { current: { id: 'regular-user', email: 'student@example.com' } as { id: string; email?: string } },
  fromMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: fromMock }) }))
vi.mock('@/lib/automations/api', () => ({
  requireUser: async () => ({ user: userRef.current, response: null }),
  getUserProductTier: async () => 'max',
  getUserTier: async () => 'standard_user',
  insertAudit: vi.fn(),
}))

import { POST } from './route'

function post(body: Record<string, unknown>) {
  return POST(new Request('https://scholarcal.test/api/automations/nlp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
  userRef.current = { id: 'regular-user', email: 'student@example.com' }
})

describe('POST /api/automations/nlp inbox beta gate', () => {
  it('TC-INBOXBETA-21: inbox cleanup drafts return 403 limited beta for non-allowlisted users', async () => {
    for (const body of [
      { prompt: 'Clean inbox by archiving read mail', inbox_provider: 'google', cleanup_mode: 'safe' },
      { prompt: 'Mark all inbox email as read', create: true, inbox_provider: 'google' },
      { prompt: 'Delete junk and promotional emails' },
    ]) {
      const res = await post(body)
      expect(res.status, body.prompt).toBe(403)
      expect(await res.json()).toEqual({ error: 'Inbox features are in limited beta', code: 'INBOX_LIMITED_BETA' })
    }
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('does not block email send drafts for non-allowlisted users', async () => {
    const res = await post({ prompt: 'Send an email to friend@example.com about lunch' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('draft')
    expect(body.draft.steps.map((s: { contract: string }) => s.contract)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^(gmail|email)\.send$/)]),
    )
  })

  it('lets the allowlisted owner draft inbox cleanup', async () => {
    userRef.current = { id: '0df3238d-6eb0-4845-a91f-0662fe5ef876' }
    const res = await post({ prompt: 'Clean inbox by archiving read mail', inbox_provider: 'google', cleanup_mode: 'safe' })
    expect(res.status).toBe(200)
    expect((await res.json()).draft.steps[0].contract).toBe('gmail.clean')
  })
})
