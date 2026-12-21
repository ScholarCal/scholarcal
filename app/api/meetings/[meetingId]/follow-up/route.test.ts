import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

const mockIsMeetingsV1Enabled = vi.fn(() => true)
const mockGetGoogleConnection = vi.fn()
const mockSendGmail = vi.fn()
const mockEnsureFreshToken = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/meetings/featureFlags', () => ({
  isMeetingsV1Enabled: () => mockIsMeetingsV1Enabled(),
}))
vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: (...args: any[]) => mockGetGoogleConnection(...args),
  sendGmail: (...args: any[]) => mockSendGmail(...args),
  ensureFreshToken: (...args: any[]) => mockEnsureFreshToken(...args),
}))

import { POST } from './route'

const GMAIL_SEND = 'https://www.googleapis.com/auth/gmail.send'
const CALENDAR = 'https://www.googleapis.com/auth/calendar'
const CONNECTION = { id: 'c1', userId: 'u1', accessToken: 'tok', refreshToken: 'r', tokenExpiresAt: null, syncCursor: null }

type Setup = { scopes?: string[] | null; existingSummary?: boolean }

function setup({ scopes = [CALENDAR, GMAIL_SEND], existingSummary = true }: Setup = {}) {
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'owner@example.com' } }, error: null })

  const meetingMaybeSingle = vi.fn(async () => ({ data: { id: 'm1', user_id: 'u1', title: 'Weekly Sync' }, error: null }))
  const meetingSelect = vi.fn(() => ({ eq: () => ({ eq: () => ({ maybeSingle: meetingMaybeSingle }) }) }))

  const summaryUpdate = vi.fn(() => ({
    eq: () => ({ eq: () => ({ select: async () => ({ data: existingSummary ? [{ id: 's1' }] : [], error: null }) }) }),
  }))
  const summaryInsert = vi.fn(async () => ({ error: null }))
  const summaryUpsert = vi.fn()

  const integrationSelect = vi.fn(() => ({
    eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { scopes }, error: null }) }) }),
  }))
  const auditInsert = vi.fn(async () => ({ error: null }))

  mockFrom.mockImplementation((table: string) => {
    if (table === 'meeting_sessions') return { select: meetingSelect }
    if (table === 'meeting_summaries') return { update: summaryUpdate, insert: summaryInsert, upsert: summaryUpsert }
    if (table === 'calendar_integrations') return { select: integrationSelect }
    if (table === 'audit_events') return { insert: auditInsert }
    return {}
  })

  return { summaryUpdate, summaryInsert, summaryUpsert, auditInsert }
}

function post(body: unknown) {
  return POST(new Request('http://localhost/api/meetings/m1/follow-up', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ meetingId: 'm1' }) })
}

const SEND = { action: 'send', confirm_send: true, to: ['a@example.com'], subject: 'Follow-up', body: 'Hi' }

beforeEach(() => {
  vi.clearAllMocks()
  mockIsMeetingsV1Enabled.mockReturnValue(true)
  mockGetGoogleConnection.mockResolvedValue(CONNECTION)
  mockEnsureFreshToken.mockImplementation(async (_db: unknown, connection: unknown) => connection)
})

describe('POST /api/meetings/[meetingId]/follow-up', () => {
  it('TC-MTG-FUP-01: returns 503 when meetings feature is disabled', async () => {
    mockIsMeetingsV1Enabled.mockReturnValue(false)
    const res = await post({})
    expect(res.status).toBe(503)
  })

  it('TC-MTG-FUP-02: draft updates only the follow-up field and never blanks the summary', async () => {
    const { summaryUpdate, summaryInsert, summaryUpsert } = setup()
    const res = await post({ action: 'draft', body: 'Thanks everyone.' })

    expect(res.status).toBe(200)
    expect(summaryUpdate).toHaveBeenCalledWith({ follow_up_email_draft: 'Thanks everyone.' })
    expect(summaryInsert).not.toHaveBeenCalled()
    expect(summaryUpsert).not.toHaveBeenCalled()
  })

  it('TC-MTG-FUP-02b: draft creates the summary row when none exists', async () => {
    const { summaryInsert } = setup({ existingSummary: false })
    const res = await post({ action: 'draft', body: 'Thanks everyone.' })

    expect(res.status).toBe(200)
    expect(summaryInsert).toHaveBeenCalledWith(expect.objectContaining({ meeting_id: 'm1', user_id: 'u1', follow_up_email_draft: 'Thanks everyone.' }))
  })

  it('TC-MTG-FUP-03: send action requires explicit confirmation', async () => {
    setup()
    const res = await post({ action: 'send', to: ['a@example.com'], subject: 'Follow-up', body: 'Hi' })
    expect(res.status).toBe(400)
    expect(mockSendGmail).not.toHaveBeenCalled()
  })

  it('TC-MTG-FUP-04: send refreshes the token, sends Gmail, records ids and audit log', async () => {
    const { summaryUpdate, auditInsert } = setup()
    mockSendGmail.mockResolvedValue({ messageId: 'msg_123', threadId: 'thr_456' })

    const res = await post(SEND)

    expect(res.status).toBe(200)
    expect(mockEnsureFreshToken).toHaveBeenCalledTimes(1)
    expect(mockSendGmail).toHaveBeenCalledTimes(1)
    expect(summaryUpdate).toHaveBeenCalledWith({
      follow_up_email_draft: 'Hi',
      follow_up_message_id: 'msg_123',
      follow_up_thread_id: 'thr_456',
    })
    expect(auditInsert).toHaveBeenCalledTimes(1)
  })

  it('TC-MTG-FUP-05: calendar-only Google grant returns a reconnect link instead of calling Gmail', async () => {
    setup({ scopes: [CALENDAR] })

    const res = await post(SEND)
    const json = await res.json()

    expect(res.status).toBe(403)
    expect(json.code).toBe('GOOGLE_SCOPE_REQUIRED')
    expect(json.reconnectUrl).toContain('/api/integrations/google/connect?scope=mail')
    expect(json.reconnectUrl).toContain('return_to=')
    expect(mockSendGmail).not.toHaveBeenCalled()
  })

  it('TC-MTG-FUP-06: Gmail insufficient-scope rejection maps to GOOGLE_SCOPE_REQUIRED', async () => {
    setup()
    mockSendGmail.mockRejectedValue(new Error('GOOGLE_MAIL_SCOPE_MISSING'))

    const res = await post(SEND)
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('GOOGLE_SCOPE_REQUIRED')
  })

  it('TC-MTG-FUP-07: expired token retries once after a forced refresh, then asks to reconnect', async () => {
    setup()
    mockSendGmail.mockRejectedValue(new Error('GOOGLE_AUTH_EXPIRED'))

    const res = await post(SEND)

    expect(mockEnsureFreshToken).toHaveBeenCalledTimes(2)
    expect(mockSendGmail).toHaveBeenCalledTimes(2)
    expect(res.status).toBe(401)
    expect((await res.json()).code).toBe('GOOGLE_RECONNECT_REQUIRED')
  })

  it('TC-MTG-FUP-08: sends the summary as clean text plus HTML, not raw markdown', async () => {
    setup()
    mockSendGmail.mockResolvedValue({ messageId: 'msg_1', threadId: 'thr_1' })

    const res = await post({ ...SEND, body: '## Overview\n- Discussed **launch**' })

    expect(res.status).toBe(200)
    const payload = mockSendGmail.mock.calls[0][1]
    expect(payload.body).toBe('Overview\n\n• Discussed launch')
    expect(payload.bodyHtml).toContain('<li>Discussed <strong>launch</strong></li>')
  })
})
