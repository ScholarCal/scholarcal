import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createZoomObfToken, decryptZoomToken, encryptZoomToken, ensureFreshZoomToken } from './zoom'

function connectionDb(expiresAt: string) {
  const row = {
    id: 'connection-1', user_id: 'user-1', user_email: 'student@example.com', status: 'active',
    access_token: encryptZoomToken('old-access'), refresh_token: encryptZoomToken('old-refresh'),
    token_expires_at: expiresAt, scopes: ['user:read:token'],
    provider_metadata: { zoomUserId: 'zoom-user-1', zoomAccountId: 'account-1' },
  }
  const maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null })
  const selectEqProvider = { maybeSingle }
  const selectEqUser = { eq: vi.fn(() => selectEqProvider) }
  const updateEqUser = { eq: vi.fn().mockResolvedValue({ error: null }) }
  const updateEqId = { eq: vi.fn(() => updateEqUser) }
  const update = vi.fn(() => updateEqId)
  return {
    db: { from: vi.fn(() => ({ select: vi.fn(() => ({ eq: vi.fn(() => selectEqUser) })), update })) } as any,
    update,
  }
}

describe('Zoom OAuth tokens', () => {
  beforeEach(() => {
    process.env.ZOOM_TOKEN_ENCRYPTION_KEY = 'test-only-encryption-secret'
    process.env.ZOOM_CLIENT_ID = 'client-id'
    process.env.ZOOM_CLIENT_SECRET = 'client-secret'
  })
  afterEach(() => vi.restoreAllMocks())

  it('encrypts tokens with authenticated encryption', () => {
    const encrypted = encryptZoomToken('sensitive-token')
    expect(encrypted).not.toContain('sensitive-token')
    expect(decryptZoomToken(encrypted)).toBe('sensitive-token')
    // Change the last ciphertext character to a different one; appending a fixed
    // 'x' was a no-op whenever the random ciphertext already ended in 'x'.
    const last = encrypted.slice(-1)
    expect(() => decryptZoomToken(`${encrypted.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`)).toThrow()
  })

  it('refreshes expired access tokens and rotates the refresh token', async () => {
    const { db, update } = connectionDb(new Date(Date.now() - 60_000).toISOString())
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, scope: 'user:read:token',
    }), { status: 200 })))
    const connection = await ensureFreshZoomToken(db, 'user-1')
    expect(connection.accessToken).toBe('new-access')
    expect(connection.refreshToken).toBe('new-refresh')
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }))
  })

  it('mints an OBF token just in time without saving it', async () => {
    const { db, update } = connectionDb(new Date(Date.now() + 3_600_000).toISOString())
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ token: 'single-use-obf' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createZoomObfToken(db, 'user-1')).resolves.toBe('single-use-obf')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.zoom.us/v2/users/zoom-user-1/token?type=onbehalf',
      expect.objectContaining({ headers: { Authorization: 'Bearer old-access' } }),
    )
    expect(update).not.toHaveBeenCalled()
  })
})
