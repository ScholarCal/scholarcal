import { beforeEach, describe, expect, it, vi } from 'vitest'

// SEC-009: inbox routes are limited to the Gmail inbox beta allowlist.
const { userRef, fromMock, runGmailInboxSyncMock, runOutlookInboxSyncMock, runTriagePipelineMock, resolveTierMock } = vi.hoisted(() => ({
  userRef: { current: { id: 'regular-user', email: 'student@example.com' } as { id: string; email?: string } },
  fromMock: vi.fn(),
  runGmailInboxSyncMock: vi.fn(),
  runOutlookInboxSyncMock: vi.fn(),
  runTriagePipelineMock: vi.fn(),
  resolveTierMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: userRef.current }, error: null }) },
    from: fromMock,
  }),
}))
vi.mock('@/lib/integrations/gmailInboxSyncWorker', () => ({ runGmailInboxSync: runGmailInboxSyncMock }))
vi.mock('@/lib/integrations/outlookInboxSyncWorker', () => ({ runOutlookInboxSync: runOutlookInboxSyncMock }))
vi.mock('@/lib/inbox/triagePipeline', () => ({ runTriagePipeline: runTriagePipelineMock }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: resolveTierMock }))

import { GET as listInbox } from './route'
import { POST as syncInbox } from './sync/route'
import { POST as triageInbox } from './triage/route'
import { POST as replyInbox } from './[id]/reply/route'

const BETA_BODY = { error: 'Inbox features are in limited beta', code: 'INBOX_LIMITED_BETA' }

function listQuery() {
  const builder: Record<string, any> = {}
  for (const m of ['select', 'eq', 'order', 'gte']) builder[m] = vi.fn(() => builder)
  builder.range = vi.fn(() => builder)
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: [{ id: 'm1' }], count: 1, error: null })
  return builder
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
  userRef.current = { id: 'regular-user', email: 'student@example.com' }
  resolveTierMock.mockResolvedValue('max')
})

describe('inbox routes for non-allowlisted users (SEC-009)', () => {
  it('TC-INBOXBETA-10: GET /api/inbox returns 403 limited beta without reading inbox_messages', async () => {
    const res = await listInbox(new Request('https://scholarcal.test/api/inbox') as any)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(BETA_BODY)
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('TC-INBOXBETA-11: POST /api/inbox/sync returns 403 and never starts a sync, for either provider', async () => {
    for (const provider of ['google', 'microsoft']) {
      const res = await syncInbox(new Request('https://scholarcal.test/api/inbox/sync', {
        method: 'POST', body: JSON.stringify({ provider }),
      }) as any)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual(BETA_BODY)
    }
    expect(runGmailInboxSyncMock).not.toHaveBeenCalled()
    expect(runOutlookInboxSyncMock).not.toHaveBeenCalled()
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('TC-INBOXBETA-12: triage and reply drafting return 403', async () => {
    const triage = await triageInbox()
    expect(triage.status).toBe(403)
    expect(runTriagePipelineMock).not.toHaveBeenCalled()

    const reply = await replyInbox(
      new Request('https://scholarcal.test/api/inbox/m1/reply', { method: 'POST', body: '{}' }) as any,
      { params: Promise.resolve({ id: 'm1' }) },
    )
    expect(reply.status).toBe(403)
    expect(await reply.json()).toEqual(BETA_BODY)
    expect(fromMock).not.toHaveBeenCalled()
  })
})

describe('inbox routes for allowlisted users (SEC-009)', () => {
  it('the owner keeps inbox access with no env configured', async () => {
    userRef.current = { id: '0df3238d-6eb0-4845-a91f-0662fe5ef876' }
    fromMock.mockReturnValue(listQuery())
    const res = await listInbox(new Request('https://scholarcal.test/api/inbox') as any)
    expect(res.status).toBe(200)
    expect((await res.json()).messages).toEqual([{ id: 'm1' }])
  })

  it('an env-allowlisted email reaches the Gmail sync worker with its email', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'student@example.com')
    const single = vi.fn(async () => ({ data: { id: 'conn-1' }, error: null }))
    const chain: any = { select: vi.fn(() => chain), eq: vi.fn(() => chain), single }
    fromMock.mockReturnValue(chain)
    runGmailInboxSyncMock.mockResolvedValue({ status: 'success' })

    const res = await syncInbox(new Request('https://scholarcal.test/api/inbox/sync', {
      method: 'POST', body: JSON.stringify({ provider: 'google' }),
    }) as any)
    expect(res.status).toBe(200)
    expect(runGmailInboxSyncMock).toHaveBeenCalledWith(expect.anything(), 'regular-user', 'conn-1', { email: 'student@example.com' })
  })
})
