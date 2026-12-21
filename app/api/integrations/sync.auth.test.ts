import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  authenticateRequestMock,
  createClientMock,
  runGoogleSyncMock,
  runMicrosoftSyncMock,
} = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  createClientMock: vi.fn(),
  runGoogleSyncMock: vi.fn(),
  runMicrosoftSyncMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: authenticateRequestMock,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

vi.mock('@/lib/integrations/googleSyncWorker', () => ({
  runGoogleSync: runGoogleSyncMock,
}))

vi.mock('@/lib/integrations/microsoftSyncWorker', () => ({
  runMicrosoftSync: runMicrosoftSyncMock,
}))

import { POST as syncGoogle } from './google/sync/route'
import { POST as syncMicrosoft } from './microsoft/sync/route'

describe('integration sync authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
    runGoogleSyncMock.mockResolvedValue({ status: 'success' })
    runMicrosoftSyncMock.mockResolvedValue({ status: 'success' })
  })

  it('runs a user bearer sync with the returned RLS client', async () => {
    const rlsClient = { from: vi.fn() }
    authenticateRequestMock.mockResolvedValue({
      supabase: rlsClient,
      user: { id: 'mobile-user' },
      authMode: 'bearer',
    })
    const request = new Request('https://scholarcal.com/api/integrations/google/sync', {
      method: 'POST',
      headers: { authorization: 'Bearer mobile-access-token' },
    })

    const response = await syncGoogle(request)

    expect(response.status).toBe(200)
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
    expect(runGoogleSyncMock).toHaveBeenCalledWith(rlsClient, 'mobile-user')
    expect(createClientMock).not.toHaveBeenCalled()
  })

  it('preserves the Microsoft service-role path without user bearer authentication', async () => {
    const serviceClient = { from: vi.fn() }
    createClientMock.mockResolvedValue(serviceClient)
    const request = new Request('https://scholarcal.com/api/integrations/microsoft/sync', {
      method: 'POST',
      headers: {
        authorization: 'Bearer service-role-key',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ userId: 'scheduled-user' }),
    })

    const response = await syncMicrosoft(request)

    expect(response.status).toBe(200)
    expect(authenticateRequestMock).not.toHaveBeenCalled()
    expect(runMicrosoftSyncMock).toHaveBeenCalledWith(serviceClient, 'scheduled-user')
  })
})
