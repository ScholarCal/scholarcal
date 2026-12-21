import { describe, expect, it } from 'vitest'
import {
  buildNativeProviderAuthorizationUrl,
  resolveNativeOAuthScopes,
} from './nativeOAuthAuthorization'
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MAIL_COMPOSE_SCOPE,
  GOOGLE_MAIL_MODIFY_SCOPE,
  GOOGLE_MAIL_READ_SCOPE,
  GOOGLE_MAIL_SCOPE,
  MICROSOFT_CALENDAR_SCOPE,
  MICROSOFT_MAIL_SCOPE,
} from './scopeCheck'

describe('native provider OAuth authorization', () => {
  it('unions existing grants into Google reconnect scopes', () => {
    const scopes = resolveNativeOAuthScopes('google', 'calendar', [GOOGLE_MAIL_SCOPE])
    expect(scopes).toContain(GOOGLE_CALENDAR_SCOPE)
    expect(scopes).toContain(GOOGLE_MAIL_SCOPE)
  })

  it('SEC-009: Google inbox scopes are denied unless the caller is allowlisted', () => {
    const denied = resolveNativeOAuthScopes('google', 'inbox', [GOOGLE_MAIL_SCOPE, GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE])
    expect(denied).toEqual(expect.arrayContaining([GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE]))
    expect(denied).not.toContain(GOOGLE_MAIL_READ_SCOPE)
    expect(denied).not.toContain(GOOGLE_MAIL_MODIFY_SCOPE)

    const allowed = resolveNativeOAuthScopes('google', 'inbox', [], { allowRestrictedGmailScopes: true })
    expect(allowed).toEqual(expect.arrayContaining([GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE]))
  })

  it('SEC-009: mail send/compose stay available to everyone', () => {
    const scopes = resolveNativeOAuthScopes('google', 'mail')
    expect(scopes).toEqual(expect.arrayContaining([GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE, GOOGLE_MAIL_COMPOSE_SCOPE]))
    expect(scopes).not.toContain(GOOGLE_MAIL_READ_SCOPE)
  })

  it('adds Microsoft mail grants without losing calendar access', () => {
    const scopes = resolveNativeOAuthScopes('microsoft', 'mail')
    expect(scopes).toContain(MICROSOFT_CALENDAR_SCOPE)
    expect(scopes).toContain(MICROSOFT_MAIL_SCOPE)
    expect(scopes).toContain('offline_access')
  })

  it('builds provider-specific system-browser URLs', () => {
    const google = new URL(buildNativeProviderAuthorizationUrl({
      provider: 'google', clientId: 'g', redirectUri: 'https://scholarcal.com/cb', state: 'native.abc', scopes: ['calendar'],
    }))
    expect(google.hostname).toBe('accounts.google.com')
    expect(google.searchParams.get('include_granted_scopes')).toBe('true')

    const microsoft = new URL(buildNativeProviderAuthorizationUrl({
      provider: 'microsoft', clientId: 'm', redirectUri: 'https://scholarcal.com/cb', state: 'native.abc', scopes: ['offline_access'],
    }))
    expect(microsoft.hostname).toBe('login.microsoftonline.com')
    expect(microsoft.searchParams.get('response_mode')).toBe('query')
  })
})
