import { createBrowserClient } from '@supabase/ssr'
import { getOAuthProviderAuthorizationOptions } from './signinProviders'
import { describe, it, expect } from 'vitest'
import {
  buildNativeOAuthCallbackUrl,
  buildWebOAuthCallbackUrl,
  resolveAuthenticatedAuthDestination,
  resolveCallbackProvider,
  resolveReturnTo,
} from './signinRedirect'

const params = (init: Record<string, string>) => new URLSearchParams(init)

describe('resolveReturnTo', () => {
  it('returns returnTo when it is a safe relative path', () => {
    expect(resolveReturnTo(params({ returnTo: '/calendar' }))).toBe('/calendar')
  })

  it('defaults to /dashboard when absent', () => {
    expect(resolveReturnTo(params({}))).toBe('/dashboard')
  })

  it('honors legacy next param when returnTo is absent', () => {
    expect(resolveReturnTo(params({ next: '/meetings' }))).toBe('/meetings')
  })

  it('prefers returnTo over legacy next', () => {
    expect(resolveReturnTo(params({ returnTo: '/calendar', next: '/meetings' }))).toBe('/calendar')
  })

  it('rejects absolute external URLs', () => {
    expect(resolveReturnTo(params({ returnTo: 'https://evil.com/phish' }))).toBe('/dashboard')
  })

  it('rejects protocol-relative URLs (//evil.com)', () => {
    expect(resolveReturnTo(params({ returnTo: '//evil.com' }))).toBe('/dashboard')
  })

  it('rejects backslash-escaped scheme-relative paths (/\\evil.com)', () => {
    expect(resolveReturnTo(params({ returnTo: '/\\evil.com' }))).toBe('/dashboard')
  })

  it('rejects empty string', () => {
    expect(resolveReturnTo(params({ returnTo: '' }))).toBe('/dashboard')
  })

  it('rejects unsafe legacy next values too', () => {
    expect(resolveReturnTo(params({ next: '//evil.com' }))).toBe('/dashboard')
  })

  it('keeps query strings on safe paths', () => {
    expect(resolveReturnTo(params({ returnTo: '/calendar?view=week' }))).toBe('/calendar?view=week')
  })

  it('preserves an extension callback and its extension id', () => {
    const extensionId = 'abcdefghijklmnopqrstuvwxyzabcdef'
    expect(resolveReturnTo(params({
      returnTo: `/auth/extension-callback?extensionId=${extensionId}`,
    }))).toBe(`/auth/extension-callback?extensionId=${extensionId}`)
  })
})

describe('resolveAuthenticatedAuthDestination', () => {
  it('sends an existing session through the extension handoff instead of the dashboard', () => {
    const extensionId = 'abcdefghijklmnopqrstuvwxyzabcdef'
    expect(resolveAuthenticatedAuthDestination('/auth/signin', params({
      returnTo: `/auth/extension-callback?extensionId=${extensionId}`,
    }))).toBe(`/auth/extension-callback?extensionId=${extensionId}`)
  })

  it('keeps other authenticated auth pages on the dashboard', () => {
    expect(resolveAuthenticatedAuthDestination('/auth/error', params({
      returnTo: '/settings',
    }))).toBe('/dashboard')
  })
})

describe('OAuth callback URLs', () => {
  const apex = 'https://scholarcal.com'
  const www = 'https://www.scholarcal.com'

  it.each([[apex, www], [www, apex]])(
    'TC-AUTH-GH-5: keeps GitHub PKCE on %s when the configured URL is %s',
    async (browserOrigin, configuredOrigin) => {
      const returnTo = '/calendar?view=week&day=2'
      const redirectTo = buildWebOAuthCallbackUrl(configuredOrigin, returnTo, 'github', browserOrigin)
      const client = createBrowserClient('https://example.supabase.co', 'test-key', {
        isSingleton: false,
        cookies: { getAll: () => [], setAll: () => {} },
      })
      const { data, error } = await client.auth.signInWithOAuth({
        provider: 'github',
        options: { redirectTo, ...getOAuthProviderAuthorizationOptions('github') },
      })
      expect(error).toBeNull()
      const auth = new URL(data.url!)
      expect(auth.searchParams.get('provider')).toBe('github')
      expect(auth.searchParams.get('code_challenge_method')).toBe('s256')
      expect(auth.searchParams.get('code_challenge')).toBeTruthy()
      expect(auth.searchParams.has('scopes')).toBe(false)
      const callback = new URL(auth.searchParams.get('redirect_to')!)
      expect(callback.origin).toBe(browserOrigin)
      expect(callback.pathname).toBe('/auth/callback')
      expect(resolveCallbackProvider(callback.searchParams)).toBe('github')
      expect(resolveReturnTo(callback.searchParams)).toBe(returnTo)
    },
  )

  it('TC-AUTH-GH-6: preserves the configured origin for other providers and look-alike hosts', () => {
    expect(new URL(buildWebOAuthCallbackUrl(apex, '/', 'google', www)).origin).toBe(apex)
    expect(new URL(buildWebOAuthCallbackUrl(apex, '/', 'github', www + '.example')).origin).toBe(apex)
  })

  it('includes the provider and a safe web return path', () => {
    expect(buildWebOAuthCallbackUrl('https://scholarcal.com/', '/calendar?view=week', 'apple')).toBe(
      'https://scholarcal.com/auth/callback?returnTo=%2Fcalendar%3Fview%3Dweek&provider=apple',
    )
  })

  it('replaces an unsafe web return path with the dashboard', () => {
    expect(buildWebOAuthCallbackUrl('https://scholarcal.com', '//evil.example', 'github')).toBe(
      'https://scholarcal.com/auth/callback?returnTo=%2Fdashboard&provider=github',
    )
  })

  it('builds the custom-scheme callback used by Capacitor', () => {
    expect(buildNativeOAuthCallbackUrl('github')).toBe('scholarcal://auth/callback?provider=github')
  })

  it('accepts supported callback providers and rejects unknown values', () => {
    expect(resolveCallbackProvider(params({ provider: 'apple' }))).toBe('apple')
    expect(resolveCallbackProvider(params({ provider: 'github' }))).toBe('github')
    expect(resolveCallbackProvider(params({ provider: 'twitter' }))).toBeNull()
    expect(resolveCallbackProvider(params({}))).toBeNull()
  })
})
