import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockSend = vi.fn()
const mockDiscard = vi.fn()
const seenOrigin: Array<string | null> = []

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: (...a: unknown[]) => mockAuthenticateRequest(...a) }))
vi.mock('@/lib/mail/heldEmails', async () => {
  const { currentAgentFeature } = await import('@/lib/integrations/googleMcp/origin')
  return {
    heldEmailDesk: () => ({
      send: (...a: unknown[]) => { seenOrigin.push(currentAgentFeature()); return mockSend(...a) },
      discard: (...a: unknown[]) => mockDiscard(...a),
    }),
  }
})

import { POST } from './route'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'

const ID = '6f1c7a52-0000-4000-8000-000000000001'
const call = (body: unknown, id = ID) => POST(
  new Request(`http://localhost/api/mail/held/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  seenOrigin.length = 0
  mockAuthenticateRequest.mockResolvedValue({ user: { id: 'u1', email: 'owner@x.com' }, authMode: 'cookie' })
})

describe('POST /api/mail/held/:id', () => {
  it('sends on the owner\'s press, as the owner even inside an agent request', async () => {
    mockSend.mockResolvedValue({ status: 'sent', providerMessageId: 'gm-1' })
    const response = await runAsAgent('ask_scholarcal', () => call({ action: 'send' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'sent', provider_message_id: 'gm-1' })
    expect(mockSend).toHaveBeenCalledWith({ id: 'u1', email: 'owner@x.com' }, ID)
    expect(seenOrigin).toEqual([null])
  })

  it('refuses an API key, so an agent cannot release its own email', async () => {
    mockAuthenticateRequest.mockResolvedValue({ user: { id: 'u1' }, authMode: 'api_key' })
    const response = await call({ action: 'send' })
    expect(response.status).toBe(401)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('answers 409 when the email was already sent or discarded', async () => {
    mockSend.mockResolvedValue({ status: 'not_pending' })
    expect((await call({ action: 'send' })).status).toBe(409)
    mockDiscard.mockResolvedValue(false)
    expect((await call({ action: 'discard' })).status).toBe(409)
  })

  it('tells the owner to check Sent when the provider failed', async () => {
    mockSend.mockResolvedValue({ status: 'failed', httpStatus: 502, body: { error: 'gmail_send_failed' } })
    const response = await call({ action: 'send' })
    expect(response.status).toBe(502)
    expect((await response.json()).message).toMatch(/Sent folder/)
  })

  it('rejects a bad id or action', async () => {
    expect((await call({ action: 'send' }, 'not-a-uuid')).status).toBe(404)
    expect((await call({ action: 'forward' })).status).toBe(400)
  })
})
