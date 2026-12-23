import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  getUserIdentities: vi.fn(),
  updateUser: vi.fn(),
  cookieGet: vi.fn(),
}))

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: mocks }),
}))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.cookieGet, set: vi.fn() }),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => { throw new Error('Supabase service role is not configured') },
}))

import { GET } from './route'

describe('OAuth callback route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUserIdentities.mockResolvedValue({ data: { identities: [] }, error: null })
    mocks.updateUser.mockResolvedValue({ data: {}, error: null })
  })

  it('exchanges an Apple code, verifies the identity, and supplies a missing name', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          email: 'jane.doe@example.com',
          user_metadata: {},
          identities: [{ provider: 'apple' }],
        },
      },
      error: null,
    })

    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?code=apple-code&provider=apple&returnTo=%2Fcalendar',
    ))

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith('apple-code')
    expect(mocks.updateUser).toHaveBeenCalledWith({
      data: { full_name: 'Jane Doe', name: 'Jane Doe', display_name: 'Jane Doe' },
    })
    expect(response.headers.get('location')).toBe('https://scholarcal.com/calendar')
  })

  it('checks the current identity list when GitHub is not embedded in the exchange response', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          email: 'octocat@example.com',
          user_metadata: { user_name: 'octocat' },
          identities: [],
        },
      },
      error: null,
    })
    mocks.getUserIdentities.mockResolvedValue({
      data: { identities: [{ provider: 'github' }] },
      error: null,
    })

    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?code=github-code&provider=github',
    ))

    expect(mocks.getUserIdentities).toHaveBeenCalledOnce()
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(response.headers.get('location')).toBe('https://scholarcal.com/dashboard')
  })

  it('preserves the complete local extension handoff after OAuth', async () => {
    const extensionId = 'abcdefghijklmnopqrstuvwxyzabcdef'
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          email: 'student@example.com',
          user_metadata: { full_name: 'Student User' },
          identities: [{ provider: 'google' }],
        },
      },
      error: null,
    })
    const returnTo = `/auth/extension-callback?extensionId=${extensionId}`
    const callback = new URL('http://localhost:3001/auth/callback')
    callback.searchParams.set('code', 'google-code')
    callback.searchParams.set('provider', 'google')
    callback.searchParams.set('returnTo', returnTo)

    const response = await GET(new NextRequest(callback))

    expect(response.headers.get('location')).toBe(`http://localhost:3001${returnTo}`)
  })

  it('TC-REF-15: a referral that cannot be credited never blocks sign-in', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mocks.cookieGet.mockImplementation((name: string) => (name === 'sc_ref' ? { value: 'ABCDEFGH' } : undefined))
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          id: 'new-user',
          created_at: new Date().toISOString(),
          email: 'friend@example.com',
          user_metadata: { full_name: 'Friend' },
          identities: [{ provider: 'google' }],
        },
      },
      error: null,
    })

    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?code=google-code&provider=google',
    ))

    expect(response.headers.get('location')).toBe('https://scholarcal.com/dashboard')
    expect(warn).toHaveBeenCalledWith('[referrals.attribute.failed]', expect.anything())
    mocks.cookieGet.mockReset()
    warn.mockRestore()
  })

  it('TC-AUTH-GH-1: forwards a provider refusal with its reason instead of missing_code', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?returnTo=%2Fcalendar&provider=github'
        + '&error=server_error&error_code=unexpected_failure'
        + '&error_description=Error+getting+user+email+from+external+provider',
    ))

    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled()
    const location = new URL(response.headers.get('location')!)
    expect(location.pathname).toBe('/auth/signin')
    expect(location.searchParams.get('error')).toBe('provider_error')
    expect(location.searchParams.get('provider')).toBe('github')
    expect(location.searchParams.get('reason')).toBe('Error getting user email from external provider')
    expect(location.searchParams.get('returnTo')).toBe('/calendar')
    expect(errorSpy).toHaveBeenCalledWith('OAuth provider error:', {
      provider: 'github',
      error: 'server_error',
      errorCode: 'unexpected_failure',
      description: 'Error getting user email from external provider',
    })
    errorSpy.mockRestore()
  })

  it('rejects a callback when the expected identity was not linked', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { user: { email: 'jane@example.com', user_metadata: {}, identities: [] } },
      error: null,
    })

    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?code=bad-code&provider=github',
    ))

    expect(response.headers.get('location')).toBe(
      'https://scholarcal.com/auth/signin?error=identity_link_failed&provider=github',
    )
    expect(errorSpy).toHaveBeenCalledWith('OAuth identity verification failed:', {
      expectedProvider: 'github',
      error: undefined,
    })
    errorSpy.mockRestore()
  })

  it('preserves an extension handoff when identity verification must be retried', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const extensionId = 'abcdefghijklmnopqrstuvwxyzabcdef'
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { user: { email: 'jane@example.com', user_metadata: {}, identities: [] } },
      error: null,
    })
    const returnTo = `/auth/extension-callback?extensionId=${extensionId}`
    const callback = new URL('http://localhost:3001/auth/callback')
    callback.searchParams.set('code', 'bad-code')
    callback.searchParams.set('provider', 'github')
    callback.searchParams.set('returnTo', returnTo)

    const response = await GET(new NextRequest(callback))
    const location = new URL(response.headers.get('location')!)

    expect(location.origin + location.pathname).toBe('http://localhost:3001/auth/signin')
    expect(location.searchParams.get('error')).toBe('identity_link_failed')
    expect(location.searchParams.get('provider')).toBe('github')
    expect(location.searchParams.get('returnTo')).toBe(returnTo)
    errorSpy.mockRestore()
  })
  it('TC-DSK-AUTH-05: a desktop handoff hands the code to the app without exchanging it (DSK-011)', async () => {
    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?code=desk-code&provider=google&returnTo=%2Fcalendar&handoff=desktop',
    ))

    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain('scholarcal-desktop://auth/callback?code=desk-code&amp;returnTo=%2Fcalendar&amp;provider=google')
  })

  it('TC-DSK-AUTH-06: a refused desktop sign-in still returns to the app with the error (DSK-011)', async () => {
    const response = await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?error=access_denied&error_description=User+cancelled&provider=google&handoff=desktop',
    ))

    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled()
    const html = await response.text()
    expect(html).toContain('scholarcal-desktop://auth/callback?provider=google&amp;error=access_denied&amp;error_description=User+cancelled')
    expect(html).toContain('Sign-in didn’t finish')
  })

  it('TC-SEC-016-07: finishes connecting a login in Settings and does not treat it as a sign-up', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { user: { email: 'a@example.com', user_metadata: { full_name: 'A' }, identities: [{ provider: 'google' }, { provider: 'github' }] } },
      error: null,
    })
    const response = await GET(new NextRequest(
      'https://www.scholarcal.com/auth/callback?code=c&provider=github&link=1&returnTo=%2Fdashboard',
    ))
    expect(response.headers.get('location')).toBe('https://www.scholarcal.com/settings?tab=account&linked=github')
    expect(mocks.cookieGet).not.toHaveBeenCalled()
  })

  it('TC-SEC-016-08: shows a refused connection in Settings, where the signed-in person can read it', async () => {
    const location = async (query: string) => new URL((await GET(new NextRequest(
      'https://scholarcal.com/auth/callback?provider=github&link=1&' + query,
    ))).headers.get('location')!)

    const taken = await location('error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked')
    expect(taken.pathname).toBe('/settings')
    expect(taken.searchParams.get('link_error')).toBe('identity_already_exists')
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled()

    mocks.exchangeCodeForSession.mockResolvedValue({ data: { user: null }, error: { code: 'bad_code_verifier', message: 'x' } })
    const failed = await location('code=c')
    expect(failed.pathname).toBe('/settings')
    expect(failed.searchParams.get('link_error')).toBe('bad_code_verifier')
  })
})
