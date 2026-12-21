import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockRpc = vi.fn()
const mockSignOut = vi.fn()
const mockCancelStripeBilling = vi.fn((_db?: unknown, _userId?: unknown): Promise<unknown> => Promise.resolve(null))

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}))
vi.mock('@/lib/billing/cancelStripeBilling', () => ({
  cancelStripeBillingForAccount: (db: unknown, userId: unknown) => mockCancelStripeBilling(db, userId),
}))

import { DELETE } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({
    user: { id: 'user-1' },
    authMode: 'cookie',
    supabase: { auth: { signOut: mockSignOut } },
  })
  mockRpc.mockResolvedValue({ error: null })
  mockSignOut.mockResolvedValue({ error: null })
  mockCancelStripeBilling.mockResolvedValue({ customerId: null, canceled: false, alreadyMissing: false })
})

describe('DELETE /api/account', () => {
  it('requires authentication', async () => {
    mockAuthenticateRequest.mockResolvedValueOnce(null)
    const response = await DELETE(new Request('https://scholarcal.com/api/account', {
      method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }),
    }))
    expect(response.status).toBe(401)
  })

  it('requires the exact destructive-action confirmation', async () => {
    const response = await DELETE(new Request('https://scholarcal.com/api/account', {
      method: 'DELETE', body: JSON.stringify({ confirmation: 'delete' }),
    }))
    expect(response.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('atomically deletes the authenticated account and clears cookie auth', async () => {
    const response = await DELETE(new Request('https://scholarcal.com/api/account', {
      method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }),
    }))
    expect(response.status).toBe(200)
    expect(mockCancelStripeBilling).toHaveBeenCalledWith(expect.anything(), 'user-1')
    expect(mockRpc).toHaveBeenCalledWith('delete_user_account', { p_user_id: 'user-1' })
    expect(mockCancelStripeBilling.mock.invocationCallOrder[0]).toBeLessThan(mockRpc.mock.invocationCallOrder[0])
    expect(mockSignOut).toHaveBeenCalled()
  })

  it('retains the account when Stripe cancellation cannot be confirmed', async () => {
    mockCancelStripeBilling.mockRejectedValueOnce(new Error('Stripe unavailable'))

    const response = await DELETE(new Request('https://scholarcal.com/api/account', {
      method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }),
    }))

    expect(response.status).toBe(502)
    expect(await response.json()).toEqual(expect.objectContaining({ code: 'BILLING_CANCELLATION_FAILED' }))
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockSignOut).not.toHaveBeenCalled()
  })

  it('does not attempt cookie sign-out for bearer authentication', async () => {
    mockAuthenticateRequest.mockResolvedValueOnce({
      user: { id: 'mobile-user' },
      authMode: 'bearer',
      supabase: { auth: { signOut: mockSignOut } },
    })
    const response = await DELETE(new Request('https://scholarcal.com/api/account', {
      method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }),
    }))
    expect(response.status).toBe(200)
    expect(mockSignOut).not.toHaveBeenCalled()
  })
})
