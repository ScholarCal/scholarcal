import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  process.env.VITE_SUPABASE_URL = 'https://mobile-auth-test.supabase.co'
  process.env.VITE_SUPABASE_ANON_KEY = 'public-test-key'
  return {
    close: vi.fn(),
    exchangeCodeForSession: vi.fn(),
    getUserIdentities: vi.fn(),
    signInWithPassword: vi.fn(),
    updateUser: vi.fn(),
  }
})

vi.mock('@capacitor/browser', () => ({
  Browser: { open: vi.fn(), close: mocks.close },
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: mocks }),
}))

import { completeAuthCallback, isAuthCallbackUrl, signInWithEmailPassword } from './auth'

describe('signInWithEmailPassword', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.signInWithPassword.mockResolvedValue({ data: { user: {} }, error: null })
  })

  it('TC-MA-01: trims the email without changing the password', async () => {
    await signInWithEmailPassword('  app-review@scholarcal.com  ', ' keeps-whitespace ')

    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'app-review@scholarcal.com',
      password: ' keeps-whitespace ',
    })
  })

  it('TC-MA-02: rejects incomplete credentials before contacting Supabase', async () => {
    await expect(signInWithEmailPassword(' ', 'password')).rejects.toThrow('Enter your email and password')
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
  })

  it('TC-MA-03: surfaces Supabase authentication failures', async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { user: null }, error: new Error('Invalid login credentials') })

    await expect(signInWithEmailPassword('review@example.com', 'wrong')).rejects.toThrow('Invalid login credentials')
  })
})

describe('isAuthCallbackUrl', () => {
  it('matches the custom-scheme callback we request from Supabase', () => {
    expect(isAuthCallbackUrl('scholarcal://auth/callback?provider=google&code=abc')).toBe(true)
  })

  it('matches a universal link that carries an auth code on the site root', () => {
    expect(isAuthCallbackUrl('https://scholarcal.com/?code=abc')).toBe(true)
    expect(isAuthCallbackUrl('https://scholarcal.com/auth/callback?provider=google&code=abc')).toBe(true)
  })

  it('matches a universal link that carries a provider error', () => {
    expect(isAuthCallbackUrl('https://scholarcal.com/?error=access_denied&error_description=denied')).toBe(true)
  })

  it('ignores deep links and pages without an auth code', () => {
    expect(isAuthCallbackUrl('https://scholarcal.com/')).toBe(false)
    expect(isAuthCallbackUrl('https://scholarcal.com/events/123?code=abc')).toBe(false)
    expect(isAuthCallbackUrl('scholarcal://notes?id=n1')).toBe(false)
    expect(isAuthCallbackUrl('not a url')).toBe(false)
  })
})

describe('completeAuthCallback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.close.mockResolvedValue(undefined)
    mocks.getUserIdentities.mockResolvedValue({ data: { identities: [] }, error: null })
    mocks.updateUser.mockResolvedValue({ data: {}, error: null })
  })

  it('completes the Apple custom-scheme callback and fills missing name metadata', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          email: 'ada.lovelace@example.com',
          user_metadata: {},
          identities: [{ provider: 'apple' }],
        },
      },
      error: null,
    })

    await completeAuthCallback('scholarcal://auth/callback?provider=apple&code=apple-code')

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith('apple-code')
    expect(mocks.updateUser).toHaveBeenCalledWith({
      data: { full_name: 'Ada Lovelace', name: 'Ada Lovelace', display_name: 'Ada Lovelace' },
    })
    expect(mocks.close).toHaveBeenCalledOnce()
  })

  it('accepts GitHub after confirming it in the linked identity list', async () => {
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

    await completeAuthCallback('scholarcal://auth/callback?provider=github&code=github-code')

    expect(mocks.getUserIdentities).toHaveBeenCalledOnce()
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(mocks.close).toHaveBeenCalledOnce()
  })

  it('recovers a sign-in code delivered via a universal link to the site root', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        user: {
          email: 'grace.hopper@example.com',
          user_metadata: { full_name: 'Grace Hopper' },
          identities: [{ provider: 'google' }],
        },
      },
      error: null,
    })

    await completeAuthCallback('https://scholarcal.com/?code=fallback-code')

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith('fallback-code')
    expect(mocks.close).toHaveBeenCalledOnce()
  })

  it('closes the browser and rejects a callback whose identity is missing', async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { user: { email: 'jane@example.com', user_metadata: {}, identities: [] } },
      error: null,
    })

    await expect(completeAuthCallback(
      'scholarcal://auth/callback?provider=github&code=bad-code',
    )).rejects.toThrow('github identity was not linked')
    expect(mocks.close).toHaveBeenCalledOnce()
  })
})
