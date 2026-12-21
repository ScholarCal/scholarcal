import { describe, expect, it } from 'vitest'
import {
  buildNativeOAuthResultUrl,
  isNativeOAuthState,
  nativeOAuthReturnUrl,
  normalizeNativeOAuthScopes,
} from './nativeOAuthState'

describe('native OAuth state helpers', () => {
  it('recognizes only sufficiently long native state values', () => {
    expect(isNativeOAuthState(`native.${'a'.repeat(40)}`)).toBe(true)
    expect(isNativeOAuthState('native.short')).toBe(false)
    expect(isNativeOAuthState('web.state')).toBe(false)
  })

  it('normalizes scopes deterministically', () => {
    expect(normalizeNativeOAuthScopes([' calendar ', 'mail', 'calendar', ''])).toEqual(['calendar', 'mail'])
  })

  it('builds an allowlisted custom-scheme result without accepting an open redirect', () => {
    expect(nativeOAuthReturnUrl('google')).toBe('scholarcal://oauth/google')
    expect(buildNativeOAuthResultUrl('scholarcal://oauth/google', { status: 'connected' }))
      .toBe('scholarcal://oauth/google?status=connected')
    expect(() => buildNativeOAuthResultUrl('https://attacker.example/callback', { status: 'connected' }))
      .toThrow('Unsupported native OAuth return URL')
  })
})
