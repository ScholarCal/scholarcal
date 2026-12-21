import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  verifyAppStoreNotification: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}))

vi.mock('@/lib/billing/appStoreVerifier', () => {
  class AppStoreVerificationError extends Error {}
  return {
    AppStoreVerificationError,
    getConfiguredAppStoreVerification: () => ({
      config: { products: new Map() },
      verifiers: {},
    }),
    verifyAppStoreNotification: mocks.verifyAppStoreNotification,
  }
})

import { POST } from './route'

function duplicateClaimDb(status: 'processing' | 'processed') {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.eq = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => ({
    data: { id: 'claim-1', status, updated_at: new Date().toISOString() },
    error: null,
  }))
  return {
    from: vi.fn(() => ({
      insert: vi.fn(async () => ({ error: { code: '23505', message: 'duplicate' } })),
      select: vi.fn(() => query),
    })),
  }
}

function request() {
  return new Request('https://scholarcal.com/api/billing/app-store/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ signedPayload: 'a'.repeat(64) }),
  })
}

describe('App Store notification claim handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.verifyAppStoreNotification.mockResolvedValue({
      payload: { notificationUUID: 'notification-1', notificationType: 'TEST' },
      environment: 'sandbox',
      verifier: {},
    })
  })

  it('returns a retryable response while another worker is processing the event', async () => {
    mocks.createAdminClient.mockReturnValue(duplicateClaimDb('processing'))

    const response = await POST(request())

    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('5')
    await expect(response.json()).resolves.toMatchObject({ error: 'Notification is already processing' })
  })

  it('acknowledges only events that were already durably processed', async () => {
    mocks.createAdminClient.mockReturnValue(duplicateClaimDb('processed'))

    const response = await POST(request())

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ received: true, duplicate: true })
  })
})

