import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureFreshToken, type GoogleConnection } from './google'

const connection: GoogleConnection = {
  id: 'connection', userId: 'user', accessToken: 'old-access',
  refreshToken: 'refresh', tokenExpiresAt: null, syncCursor: null,
}

function database() {
  const query: any = {
    is: vi.fn(() => query), eq: vi.fn(() => query), select: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: { id: connection.id }, error: null })),
  }
  const update = vi.fn((_payload: Record<string, unknown>) => query)
  return { client: { from: vi.fn(() => ({ update })) } as any, update }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('Google token recovery', () => {
  it('retries a transient refresh failure without expiring the connection', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: 'server_error' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'new-access', refresh_token: 'rotated', expires_in: 3600 }))
    vi.stubGlobal('fetch', fetcher)
    const db = database()
    const pending = ensureFreshToken(db.client, connection)
    await vi.runAllTimersAsync()
    const result = await pending
    expect(result.accessToken).toBe('new-access')
    expect(result.refreshToken).toBe('rotated')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(db.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'active', refresh_token: 'rotated' }))
  })

  it('does not misclassify OAuth configuration failures as revoked user consent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'invalid_client' }, { status: 401 })))
    const db = database()
    await expect(ensureFreshToken(db.client, connection)).rejects.toThrow('GOOGLE_TOKEN_REFRESH_FAILED:401')
    expect(db.update).not.toHaveBeenCalled()
  })

  it('marks invalid grants expired and preserves stored credentials', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'invalid_grant' }, { status: 400 })))
    const db = database()
    await expect(ensureFreshToken(db.client, connection)).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
    expect(db.update).toHaveBeenCalledExactlyOnceWith({ status: 'expired', last_sync_error: 'invalid_grant' })
  })

  it('AST-041 expires a revoked Google grant even when access_token is null', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'revoked_token' }, { status: 400 }))
    const db = database()
    await expect(ensureFreshToken(db.client, { ...connection, accessToken: '' })).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
    expect(db.update.mock.results[0].value.is).toHaveBeenCalledWith('access_token', null)
    expect(db.update).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'revoked_token' })
  })

  it('refreshes malformed expiry timestamps and retains an unrotated refresh token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'new-access', expires_in: 3600 })))
    const db = database()
    const result = await ensureFreshToken(db.client, { ...connection, tokenExpiresAt: 'invalid' })
    expect(result.refreshToken).toBe('refresh')
    expect(db.update.mock.calls[0][0]).not.toHaveProperty('refresh_token')
  })

  it('rejects malformed successful responses without damaging saved credentials', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ expires_in: 3600 })))
    const db = database()
    await expect(ensureFreshToken(db.client, connection)).rejects.toThrow('GOOGLE_TOKEN_REFRESH_INVALID_RESPONSE')
    expect(db.update).not.toHaveBeenCalled()
  })
})
