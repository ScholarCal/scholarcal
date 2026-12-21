import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { persistGoogleOAuthConnection, persistGoogleSyncCursor } from './googleConnection'

function createSupabaseMock() {
  const upsert = vi.fn(async () => ({ error: null }))
  const query = { error: null } as { error: null; eq: ReturnType<typeof vi.fn> }
  const eq = vi.fn(() => query)
  query.eq = eq
  const update = vi.fn(() => query)
  const from = vi.fn((table: string) => {
    if (table === 'calendar_integrations') {
      return { upsert, update }
    }
    return { upsert }
  })

  return {
    client: { from } as unknown as SupabaseClient<Database>,
    from,
    upsert,
    update,
    eq,
  }
}

describe('googleConnection.ts', () => {
  it('TC-GC-01: upserts Google OAuth tokens using user_id/provider parity', async () => {
    const { client, from, upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection(client, {
      userId: 'user-1',
      accessToken: 'access-123',
      refreshToken: 'refresh-456',
      expiresAt: 1735689600,
      scope: 'openid email profile https://www.googleapis.com/auth/calendar.readonly',
    })

    expect(from).toHaveBeenCalledWith('calendar_integrations')
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        provider: 'google',
        access_token: 'access-123',
        refresh_token: 'refresh-456',
        status: 'active',
      }),
      { onConflict: 'user_id,provider' }
    )
  })

  it('TC-GC-02: stores token_expires_at as ISO and omits undefined refresh token', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-2',
      accessToken: 'access-xyz',
      expiresAt: 1735689600,
      scope: 'calendar.readonly',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload.token_expires_at).toBe('2025-01-01T00:00:00.000Z')
    expect(payload).not.toHaveProperty('refresh_token')
    expect(payload.scopes).toEqual(['calendar.readonly'])
  })

  it('TC-GC-03: persists inbound Google sync token on active connection', async () => {
    const { update, eq } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-3',
      syncCursor: 'google-next-sync-token-123',
      lastSyncAt: '2026-02-24T13:15:00.000Z',
    })

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_cursor: 'google-next-sync-token-123',
        last_sync_at: '2026-02-24T13:15:00.000Z',
        status: 'active',
      })
    )
    expect(eq).toHaveBeenNthCalledWith(1, 'user_id', 'user-3')
    expect(eq).toHaveBeenNthCalledWith(2, 'provider', 'google')
  })

  it('TC-GC-04: ignores blank inbound sync token so we never regress cursor state', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-4',
      syncCursor: '   ',
      lastSyncAt: '2026-02-24T13:20:00.000Z',
    })

    expect(update).not.toHaveBeenCalled()
  })

  it('TC-GC-05: does not overwrite existing refresh token when oauth callback omits refresh_token', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-5',
      accessToken: 'access-no-refresh',
      expiresAt: 1735689600,
      scope: 'calendar.readonly',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('refresh_token')
  })

  it('TC-GC-06: ignores blank refresh_token values so existing refresh token is preserved', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-6',
      accessToken: 'access-blank-refresh',
      refreshToken: '   ',
      expiresAt: 1735689600,
      scope: 'calendar.readonly',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('refresh_token')
  })

  it('TC-GC-07: omits token_expires_at when oauth callback provides no expires_at so existing expiry is not clobbered', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-7',
      accessToken: 'access-no-expiry',
      refreshToken: 'refresh-7',
      scope: 'calendar.readonly',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('token_expires_at')
  })

  it('TC-GC-08: ignores non-positive expires_at values to avoid persisting immediate-expiry timestamps', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-8',
      accessToken: 'access-zero-expiry',
      refreshToken: 'refresh-8',
      expiresAt: 0,
      scope: 'calendar.readonly',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('token_expires_at')
  })

  it('TC-GC-09: normalizes OAuth scopes to unique values so persistence remains stable across repeated callbacks', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-9',
      accessToken: 'access-scopes',
      scope: 'openid   email email   profile   openid',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload.scopes).toEqual(['openid', 'email', 'profile'])
  })

  it('TC-GC-10: omits scopes when OAuth callback does not include scope so existing grants are not clobbered', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-10',
      accessToken: 'access-no-scope',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('scopes')
  })

  it('TC-GC-11: treats whitespace-only scope as omitted so OAuth reconnect does not clear existing grants', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-11',
      accessToken: 'access-blank-scope',
      scope: '    ',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload).not.toHaveProperty('scopes')
  })

  it('TC-GC-12: falls back to now when inbound lastSyncAt is whitespace so we never persist an invalid timestamp', async () => {
    const { update } = createSupabaseMock()

    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-17T13:00:00.000Z'))

    try {
      await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
        userId: 'user-12',
        syncCursor: 'google-next-sync-token-456',
        lastSyncAt: '   ',
      })
    } finally {
      vi.useRealTimers()
    }

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_cursor: 'google-next-sync-token-456',
        last_sync_at: '2026-03-17T13:00:00.000Z',
        status: 'active',
      })
    )
  })

  it('TC-GC-13: accepts comma-delimited scope payloads from OAuth callbacks and normalizes them with dedupe', async () => {
    const { upsert } = createSupabaseMock()

    await persistGoogleOAuthConnection({ from: vi.fn(() => ({ upsert })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-13',
      accessToken: 'access-comma-scope',
      scope: 'openid,email, profile,openid',
    })

    const payload = upsert.mock.calls[0][0]
    expect(payload.scopes).toEqual(['openid', 'email', 'profile'])
  })

  it('TC-GC-14: normalizes JSON per-calendar sync cursor payloads so blank tokens are never persisted', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-14',
      syncCursor: '{"primary":" tok-primary ","team":"   ","eng":"tok-eng"}',
      lastSyncAt: '2026-03-20T13:02:00.000Z',
    })

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_cursor: '{"primary":"tok-primary","eng":"tok-eng"}',
        last_sync_at: '2026-03-20T13:02:00.000Z',
        status: 'active',
      })
    )
  })

  it('TC-GC-15: ignores array-shaped sync cursor payloads to preserve DB parity with object-per-calendar format', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-15',
      syncCursor: '["legacy-array-token"]',
      lastSyncAt: '2026-03-20T13:10:00.000Z',
    })

    expect(update).not.toHaveBeenCalled()
  })

  it('TC-GC-16: trims per-calendar keys and ignores blank calendar ids in JSON sync cursor payloads', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-16',
      syncCursor: '{" primary ":"tok-primary","   ":"tok-blank","eng":" tok-eng "}',
      lastSyncAt: '2026-03-22T12:30:00.000Z',
    })

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_cursor: '{"primary":"tok-primary","eng":"tok-eng"}',
        last_sync_at: '2026-03-22T12:30:00.000Z',
        status: 'active',
      })
    )
  })

  it('TC-GC-17: unwraps JSON-string sync cursor payloads so inbound tokens are persisted without quote wrappers', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-17',
      syncCursor: '" tok-quoted "',
      lastSyncAt: '2026-03-25T13:00:00.000Z',
    })

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        sync_cursor: 'tok-quoted',
        last_sync_at: '2026-03-25T13:00:00.000Z',
        status: 'active',
      })
    )
  })

  it('TC-GC-18: ignores JSON-null sync cursor payloads so invalid inbound cursors never overwrite persisted state', async () => {
    const { update } = createSupabaseMock()

    await persistGoogleSyncCursor({ from: vi.fn(() => ({ update })) } as unknown as SupabaseClient<Database>, {
      userId: 'user-18',
      syncCursor: 'null',
      lastSyncAt: '2026-03-26T13:00:00.000Z',
    })

    expect(update).not.toHaveBeenCalled()
  })
})
