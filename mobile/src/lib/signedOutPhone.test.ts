import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const os = vi.hoisted(() => ({
  unregister: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
  checkPermissions: vi.fn(async () => ({ receive: 'denied' })),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
  registerPlugin: () => ({}),
}))
vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: { unregister: os.unregister, removeAllDeliveredNotifications: os.clear, checkPermissions: os.checkPermissions },
}))
vi.mock('./auth', () => ({ supabase: { auth: {} }, completeAuthCallback: vi.fn(), isAuthCallbackUrl: () => false }))

import { releaseDevicePush, silenceSignedOutPhone } from './native'
import { DevicePushToken } from './pushRegistration'
import { classifyRefresh, keepSessionWhenRateLimited } from './sessionBootstrap'

beforeEach(() => vi.clearAllMocks())

describe('NTF-026 a phone with no session receives nothing', () => {
  it('TC-NTF-026-01: a session that ended by itself stops delivery on the phone and clears what it shows', async () => {
    await silenceSignedOutPhone()
    expect(os.unregister).toHaveBeenCalledTimes(1)
    expect(os.clear).toHaveBeenCalledTimes(1)
  })

  it('TC-NTF-026-02: a plugin failure never escapes', async () => {
    os.unregister.mockRejectedValueOnce(new Error('no bridge'))
    os.clear.mockRejectedValueOnce(new Error('no bridge'))
    await expect(silenceSignedOutPhone()).resolves.toBeUndefined()
  })

  it('TC-NTF-026-03: Sign out also stops delivery on the phone, in case the server never heard the release', async () => {
    await releaseDevicePush()
    expect(os.unregister).toHaveBeenCalledTimes(1)
  })

  it('TC-NTF-026-04: registrations are refused until the next sign-in', async () => {
    const device = new DevicePushToken()
    const upsert = vi.fn(async () => {})
    device.close()
    await device.register('token-a', upsert)
    expect(upsert).not.toHaveBeenCalled()
    expect(device.reopen()).toBe(true)
    await device.register('token-a', upsert)
    expect(upsert).toHaveBeenCalledTimes(1)
  })

  it('TC-NTF-026-05: the app silences the phone only once launch has decided no one is signed in', () => {
    const app = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8')
    expect(app).toMatch(/if \(loading \|\| user\) return\s+void silenceSignedOutPhone\(\)/)
  })
})

describe('IOS-026 a rate-limited refresh keeps the sign-in', () => {
  const KEY = 'session'
  const run = async (status: number, wrap: boolean) => {
    const store = new Map([[KEY, JSON.stringify({ access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) - 60, user: { id: 'u' } })]])
    const answer: typeof fetch = async () => new Response(JSON.stringify({ code: 'x', message: 'no' }), { status, headers: { 'content-type': 'application/json' } })
    const client = createClient('https://example.supabase.co', 'key', {
      auth: { storageKey: KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v) }, removeItem: (k) => { store.delete(k) } } },
      global: { fetch: wrap ? keepSessionWhenRateLimited(answer) : answer },
    })
    vi.useFakeTimers()
    try {
      const pending = client.auth.getSession()
      await vi.advanceTimersByTimeAsync(60_000)
      return { result: await pending, kept: store.has(KEY) }
    } finally { vi.useRealTimers() }
  }

  it('TC-IOS-026-01: supabase-js drops the session on 429, and keeps it through the wrapper', async () => {
    expect((await run(429, false)).kept).toBe(false)
    const wrapped = await run(429, true)
    expect(wrapped.kept).toBe(true)
    expect(classifyRefresh({ session: null, error: wrapped.result.error })).toBe('transient')
  })

  it('TC-IOS-026-02: a refresh token the server rejects still ends the session', async () => {
    expect((await run(400, true)).kept).toBe(false)
  })

  it('TC-IOS-026-03: only refresh answers are rewritten', async () => {
    const send = keepSessionWhenRateLimited(async () => new Response('{}', { status: 429 }))
    expect((await send('https://x.supabase.co/auth/v1/token?grant_type=password')).status).toBe(429)
    expect((await send('https://x.supabase.co/auth/v1/token?grant_type=refresh_token')).status).toBe(503)
  })

  it('TC-IOS-026-04: 429 and a superseded refresh are not a dead session', () => {
    expect(classifyRefresh({ error: { status: 429 } })).toBe('transient')
    expect(classifyRefresh({ error: { name: 'AuthRefreshDiscardedError', status: 409 } })).toBe('transient')
    expect(classifyRefresh({ error: { name: 'AuthApiError', status: 400 } })).toBe('dead')
  })
})
