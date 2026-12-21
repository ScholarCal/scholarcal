import { describe, expect, it } from 'vitest'
import { describeSignInError, sanitizeProviderErrorReason } from './signinErrors'

const describe_ = (query: string) => describeSignInError(new URLSearchParams(query))

describe('describeSignInError', () => {
  it('TC-AUTH-GH-2: names the provider and its reason for a refused sign-in', () => {
    expect(describe_('error=provider_error&provider=github&reason=Error+getting+user+email+from+external+provider'))
      .toBe('GitHub sign-in failed: Error getting user email from external provider')
  })

  it('TC-AUTH-GH-3: never prints a bare internal code', () => {
    expect(describe_('error=callback_error&code=missing_code&provider=github'))
      .toBe('GitHub sign-in did not finish (missing_code). Please try again.')
    expect(describe_('error=identity_link_failed&provider=github'))
      .toBe('GitHub sign-in finished, but that account could not be linked. Please try again.')
    expect(describe_('error=provider_error')).toBe('Sign-in failed. Please try again.')
  })

  it('returns nothing without an error', () => {
    expect(describe_('returnTo=%2Fdashboard')).toBeNull()
  })

  it('bounds and flattens a provider reason', () => {
    expect(sanitizeProviderErrorReason('a\n\n b')).toBe('a b')
    expect(sanitizeProviderErrorReason('x'.repeat(500))?.length).toBe(200)
    expect(sanitizeProviderErrorReason('   ')).toBeNull()
  })

  it('TC-AUTH-GH-4: keeps a literal plus sign, which URLSearchParams has already decoded', () => {
    const params = new URLSearchParams('error=provider_error&provider=github&reason=Email+user%2Bgh%40example.com+is+taken')
    expect(describeSignInError(params)).toBe('GitHub sign-in failed: Email user+gh@example.com is taken')
  })
})
