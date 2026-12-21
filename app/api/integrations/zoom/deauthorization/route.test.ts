import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createAdminClientMock, containsMock } = vi.hoisted(() => ({
  createAdminClientMock: vi.fn(),
  containsMock: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }))

import { POST } from './route'

describe('POST /api/integrations/zoom/deauthorization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.ZOOM_CLIENT_ID = 'zoom-client'
    process.env.ZOOM_WEBHOOK_SECRET_TOKEN = 'webhook-secret'
    containsMock.mockResolvedValue({ error: null })
    const eqProvider = { contains: containsMock }
    const deleteQuery = { eq: vi.fn(() => eqProvider) }
    createAdminClientMock.mockReturnValue({ from: vi.fn(() => ({ delete: vi.fn(() => deleteQuery) })) })
  })

  function signedRequest(body: string, signatureOverride?: string) {
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = signatureOverride ?? `v0=${createHmac('sha256', 'webhook-secret')
      .update(`v0:${timestamp}:${body}`).digest('hex')}`
    return new Request('https://scholarcal.com/api/integrations/zoom/deauthorization', {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-zm-request-timestamp': timestamp, 'x-zm-signature': signature },
    })
  }

  it('deletes the matching Zoom connection for a verified event', async () => {
    const body = JSON.stringify({ event: 'app_deauthorized', payload: { client_id: 'zoom-client', user_id: 'zoom-user' } })
    const response = await POST(signedRequest(body))
    expect(response.status).toBe(200)
    expect(containsMock).toHaveBeenCalledWith('provider_metadata', { zoomUserId: 'zoom-user' })
  })

  it('rejects an invalid webhook signature before accessing storage', async () => {
    const body = JSON.stringify({ event: 'app_deauthorized', payload: { client_id: 'zoom-client', user_id: 'zoom-user' } })
    const response = await POST(signedRequest(body, 'v0=invalid'))
    expect(response.status).toBe(401)
    expect(createAdminClientMock).not.toHaveBeenCalled()
  })
})
