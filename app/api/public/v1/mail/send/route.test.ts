import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockHold = vi.fn()
const mockSendUserMail = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...a: unknown[]) => mockValidateApiKeyFromHeader(...a),
  requireScope: (...a: unknown[]) => mockRequireScope(...a),
}))
vi.mock('@/lib/mail/sendUserMail', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mail/sendUserMail')>('@/lib/mail/sendUserMail')
  return { ...actual, sendUserMail: (...a: unknown[]) => mockSendUserMail(...a) }
})
vi.mock('@/lib/mail/heldEmails', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mail/heldEmails')>('@/lib/mail/heldEmails')
  return { ...actual, heldEmailDesk: () => ({ hold: (...a: unknown[]) => mockHold(...a) }) }
})

import { POST } from './route'
import { HeldEmailLimitError } from '@/lib/mail/heldEmails'

const GOOD_BODY = { provider: 'google', to: ['a@b.com'], cc: ['c@d.com'], subject: 'Hi', body: 'There' }
function req(body: unknown) {
  return new Request('http://localhost/api/public/v1/mail/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer k' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:write'] })
  mockRequireScope.mockReturnValue(true)
  mockHold.mockResolvedValue({ id: '6f1c7a52-0000-4000-8000-000000000001', provider: 'google' })
})

describe('POST /api/public/v1/mail/send', () => {
  it('holds an agent-written email for the owner\'s Send click instead of sending it (SEC-013)', async () => {
    const response = await POST(req(GOOD_BODY))
    const body = await response.json()
    expect(response.status).toBe(202)
    expect(body).toMatchObject({ status: 'held', held_email_id: '6f1c7a52-0000-4000-8000-000000000001' })
    expect(mockSendUserMail).not.toHaveBeenCalled()
    expect(mockHold).toHaveBeenCalledWith('user-1', 'public_api_agent', expect.objectContaining({
      provider: 'google', to: ['a@b.com'], cc: ['c@d.com'], bcc: [], subject: 'Hi', body: 'There',
    }))
  })

  it('refuses attachments rather than holding an email without them', async () => {
    const response = await POST(req({ ...GOOD_BODY, attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf', contentBase64: 'AAAA' }] }))
    expect(response.status).toBe(422)
    expect(mockHold).not.toHaveBeenCalled()
  })

  it('answers 429 once too many emails are waiting', async () => {
    mockHold.mockRejectedValue(new HeldEmailLimitError())
    const response = await POST(req(GOOD_BODY))
    expect(response.status).toBe(429)
  })

  it('rejects a malformed body', async () => {
    const response = await POST(req({ provider: 'google', to: [], subject: '', body: '' }))
    expect(response.status).toBe(400)
    expect(mockHold).not.toHaveBeenCalled()
  })

  it('rejects a key without agent:write', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await POST(req(GOOD_BODY))
    expect(response.status).toBe(403)
  })

  it('rejects an invalid key', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    const response = await POST(req(GOOD_BODY))
    expect(response.status).toBe(401)
  })
})
