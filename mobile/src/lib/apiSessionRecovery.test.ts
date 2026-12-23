import { readFileSync } from 'node:fs'
import path from 'node:path'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(async (_options?: unknown) => ({ error: null })),
}))
vi.mock('./auth', () => ({ supabase: { auth } }))

import { apiJson } from './api'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

describe('IOS-018 a request never signs the phone out over a network failure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.getSession.mockResolvedValue({ data: { session: null } })
  })

  it('TC-IOS-018-01: an expired token that cannot be refreshed offline keeps the sign-in', async () => {
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: new AuthRetryableFetchError('Load failed', 0) })
    await expect(apiJson('/api/settings')).rejects.toMatchObject({ status: 0 })
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('TC-IOS-018-02: a 401 followed by a failed network refresh keeps the sign-in', async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: 'old' } } })
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    auth.refreshSession.mockRejectedValue(new TypeError('Load failed'))
    await expect(apiJson('/api/settings')).rejects.toMatchObject({ status: 0 })
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('TC-IOS-018-03: a refresh token the server rejects signs out this phone only', async () => {
    auth.refreshSession.mockResolvedValue({ data: { session: null }, error: new AuthApiError('Invalid Refresh Token: Refresh Token Not Found', 400, 'refresh_token_not_found') })
    await expect(apiJson('/api/settings')).rejects.toMatchObject({ status: 401 })
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('TC-IOS-018-04: a successful refresh retries the request with the new token', async () => {
    auth.refreshSession.mockResolvedValue({ data: { session: { access_token: 'fresh' } }, error: null })
    fetchMock.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    await expect(apiJson('/api/settings')).resolves.toEqual({ ok: true })
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Authorization')).toBe('Bearer fresh')
    expect(auth.signOut).not.toHaveBeenCalled()
  })
})

describe('NTF-023 an explicit sign-out clears the notifications already on the phone', () => {
  const settings = readFileSync(path.resolve(__dirname, '../screens/SettingsScreen.tsx'), 'utf8')
  const native = readFileSync(path.resolve(__dirname, 'native.ts'), 'utf8')

  it('TC-NTF-023-01: Sign out and Delete account clear delivered notifications before the session ends', () => {
    const signOut = settings.slice(settings.indexOf('const signOut = async'), settings.indexOf('const deleteAccount'))
    expect(signOut).toMatch(/await releaseDevicePush\(\)[\s\S]*await clearDeliveredNotifications\(\)[\s\S]*await supabase\.auth\.signOut\(\{ scope: 'local' \}\)/)
    const remove = settings.slice(settings.indexOf('const deleteAccount'), settings.indexOf('const openPublicPage'))
    expect(remove).toMatch(/await clearDeliveredNotifications\(\)\s+await supabase\.auth\.signOut\(\)/)
  })

  it('TC-NTF-023-02: clearing uses the push plugin and never throws', () => {
    const clear = native.slice(native.indexOf('export async function clearDeliveredNotifications'))
    expect(clear).toMatch(/PushNotifications\.removeAllDeliveredNotifications\(\)\.catch\(\(\) => undefined\)/)
  })
})

describe('SEC-017 signing out ends the session on this device only', () => {
  it('TC-SEC-017-01: the iPhone and the web app both sign out with local scope', () => {
    const settings = readFileSync(path.resolve(__dirname, '../screens/SettingsScreen.tsx'), 'utf8')
    const web = readFileSync(path.resolve(__dirname, '../../../src/providers/AuthProvider.tsx'), 'utf8')
    const phone = settings.slice(settings.indexOf('const signOut = async'), settings.indexOf('const deleteAccount'))
    expect(phone).toContain("signOut({ scope: 'local' })")
    expect(web).toContain("auth.signOut({ scope: 'local' })")
  })
})
