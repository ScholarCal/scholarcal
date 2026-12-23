import { describe, expect, it } from 'vitest'
import {
  buildLinkCallbackUrl,
  describeLinkFailure,
  describeLinkResult,
  isLinkCallback,
  linkResultPath,
  listSignInMethods,
  newAccountProvider,
} from './signInMethods'
import { resolveCallbackProvider } from './signinRedirect'

const identity = (provider: string, email?: string) => ({
  id: provider, user_id: 'u', identity_id: `${provider}-id`, provider,
  identity_data: email ? { email } : {},
})
const byId = (methods: ReturnType<typeof listSignInMethods>) =>
  Object.fromEntries(methods.map(method => [method.id, method]))

describe('sign-in methods on one account (SEC-016)', () => {
  it('TC-SEC-016-01: lists every provider and shows which login is connected', () => {
    const methods = byId(listSignInMethods([identity('google', 'a@example.com')], 'a@example.com'))
    expect(Object.keys(methods)).toEqual(['google', 'azure', 'apple', 'github'])
    expect(methods.google).toMatchObject({ name: 'Google', email: 'a@example.com' })
    expect(methods.google.identity).toBeTruthy()
    expect(methods.github.identity).toBeNull()
  })

  it('TC-SEC-016-02: never offers to disconnect the last way in', () => {
    const only = byId(listSignInMethods([identity('google')], 'a@example.com'))
    expect(only.google.canDisconnect).toBe(false)
    // The web sign-in page has no email form, so a password alone is not a way back in.
    const withEmail = byId(listSignInMethods([identity('google'), identity('email')], 'a@example.com'))
    expect(withEmail.google.canDisconnect).toBe(false)
    const both = byId(listSignInMethods([identity('google'), identity('github')], 'a@example.com'))
    expect(both.google.canDisconnect).toBe(true)
    expect(both.github.canDisconnect).toBe(true)
    expect(both.apple.canDisconnect).toBe(false)
  })

  it('TC-SEC-016-03: a wallet account can drop its only provider because its last wallet cannot be unlinked', () => {
    const methods = byId(listSignInMethods([identity('email'), identity('github')], 'x@wallet.scholarcal.com'))
    expect(methods.github.canDisconnect).toBe(true)
  })

  it('TC-SEC-016-04: returns to the host that started linking, where the PKCE verifier cookie is', () => {
    for (const origin of ['https://scholarcal.com', 'https://www.scholarcal.com']) {
      const url = new URL(buildLinkCallbackUrl(origin, 'google'))
      expect(url.origin).toBe(origin)
      expect(url.pathname).toBe('/auth/callback')
      expect(isLinkCallback(url.searchParams)).toBe(true)
      expect(resolveCallbackProvider(url.searchParams)).toBe('google')
      expect(url.searchParams.get('returnTo')).toBe('/settings?tab=account')
    }
    expect(isLinkCallback(new URLSearchParams('provider=google'))).toBe(false)
  })

  it('TC-SEC-016-05: explains each outcome in plain words', () => {
    const read = (path: string) => describeLinkResult(new URL(path, 'https://scholarcal.com').searchParams)
    expect(read(linkResultPath('github'))).toEqual({
      ok: true, message: 'GitHub is connected. You can now sign in to this account with it.',
    })
    const taken = read(linkResultPath('github', 'identity_already_exists'))
    expect(taken?.ok).toBe(false)
    expect(taken?.message).toContain('already belongs to another ScholarCal account')
    expect(describeLinkFailure('google', 'manual_linking_disabled')).toContain('not turned on')
    expect(describeLinkFailure('google', 'other', 'Access denied')).toBe('Google could not be connected: Access denied')
    expect(describeLinkFailure('google', 'other')).toBe('Google could not be connected. Please try again.')
    expect(read('/settings?tab=account')).toBeNull()
  })

  it('TC-SEC-016-06: ignores outcomes for unknown providers', () => {
    expect(describeLinkResult(new URLSearchParams('linked=evil'))).toBeNull()
    expect(describeLinkResult(new URLSearchParams('link_provider=evil&link_error=x'))).toBeNull()
  })

  it('TC-SEC-016-09: offers to remove a new account only on its first day and with a single login', () => {
    const now = Date.parse('2026-12-22T12:00:00Z')
    const user = (created_at: string, ...providers: string[]) => ({ created_at, identities: providers.map(p => identity(p)) })
    expect(newAccountProvider(user('2026-12-22T11:00:00Z', 'github'), now)).toBe('github')
    expect(newAccountProvider(user('2026-12-20T11:00:00Z', 'github'), now)).toBeNull()
    expect(newAccountProvider(user('2026-12-22T11:00:00Z', 'google', 'github'), now)).toBeNull()
    expect(newAccountProvider(user('2026-12-22T11:00:00Z', 'email'), now)).toBeNull()
    expect(newAccountProvider(user('', 'github'), now)).toBeNull()
    expect(newAccountProvider(null, now)).toBeNull()
  })
})
