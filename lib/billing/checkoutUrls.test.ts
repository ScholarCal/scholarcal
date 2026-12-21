import { describe, expect, it } from 'vitest'
import { checkoutReturnOrigins, validateCheckoutReturnUrl } from './checkoutUrls'

const allowedOrigins = ['https://scholarcal.com', 'http://localhost:3001']

describe('validateCheckoutReturnUrl', () => {
  it('trusts only configured redirect origins in production', () => {
    // Both hostnames serve the app, so both are trusted; nothing else is.
    expect(checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'https://scholarcal.com',
      requestOrigin: 'https://attacker.example',
    })).toEqual(['https://scholarcal.com', 'https://www.scholarcal.com'])
    expect(checkoutReturnOrigins({
      production: true,
      requestOrigin: 'https://attacker.example',
    })).toEqual([])
    expect(checkoutReturnOrigins({
      production: false,
      configuredOrigin: 'https://scholarcal.com',
      requestOrigin: 'http://localhost:3001',
    })).toEqual(['http://localhost:3001', 'https://scholarcal.com', 'https://www.scholarcal.com'])
  })

  it('accepts only the expected ScholarCal return page', () => {
    expect(validateCheckoutReturnUrl({
      rawUrl: 'https://scholarcal.com/dashboard?billing=success',
      kind: 'success',
      allowedOrigins,
    })).toBe('https://scholarcal.com/dashboard?billing=success')

    expect(validateCheckoutReturnUrl({
      rawUrl: 'http://localhost:3001/pricing?billing=cancelled',
      kind: 'cancel',
      allowedOrigins,
    })).toBe('http://localhost:3001/pricing?billing=cancelled')
  })

  it('rejects external origins, credentials, fragments, and unexpected paths', () => {
    for (const rawUrl of [
      'https://attacker.example/dashboard',
      'https://scholarcal.com.evil.example/dashboard',
      'https://user:pass@scholarcal.com/dashboard',
      'https://scholarcal.com/dashboard/next',
      'https://scholarcal.com/dashboard#redirect',
    ]) {
      expect(validateCheckoutReturnUrl({ rawUrl, kind: 'success', allowedOrigins })).toBeNull()
    }
  })

  it('does not allow insecure production return URLs', () => {
    expect(validateCheckoutReturnUrl({
      rawUrl: 'http://scholarcal.com/dashboard',
      kind: 'success',
      allowedOrigins: ['http://scholarcal.com'],
    })).toBeNull()
  })

  it('TC-BILL-W1: a visitor on the www host can still check out', () => {
    // Both hostnames answer 200 and neither redirects, so whichever one
    // NEXT_PUBLIC_APP_URL names, half the visitors arrive on the other and
    // used to be refused with "Invalid checkout return URL".
    const origins = checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'https://scholarcal.com',
      requestOrigin: 'https://www.scholarcal.com',
    })
    expect(validateCheckoutReturnUrl({
      rawUrl: 'https://www.scholarcal.com/dashboard?billing=success',
      kind: 'success',
      allowedOrigins: origins,
    })).toBe('https://www.scholarcal.com/dashboard?billing=success')
  })

  it('TC-BILL-W2: it works the other way round too, if www is the configured host', () => {
    const origins = checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'https://www.scholarcal.com',
      requestOrigin: 'https://scholarcal.com',
    })
    expect(origins).toEqual(['https://www.scholarcal.com', 'https://scholarcal.com'])
  })

  it('TC-BILL-W3: only that one hostname pair is added, never a wider domain', () => {
    // "www.www.", a bare label, and any other subdomain stay out.
    expect(checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'https://app.scholarcal.com',
      requestOrigin: 'https://scholarcal.com',
    })).toEqual(['https://app.scholarcal.com', 'https://www.app.scholarcal.com'])

    const origins = checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'https://scholarcal.com',
      requestOrigin: 'https://evil.example',
    })
    for (const rawUrl of [
      'https://evil.example/dashboard',
      'https://www.scholarcal.com.evil.example/dashboard',
      'https://staging.scholarcal.com/dashboard',
    ]) {
      expect(validateCheckoutReturnUrl({ rawUrl, kind: 'success', allowedOrigins: origins })).toBeNull()
    }
  })

  it('TC-BILL-W4: a host with no domain gains no sibling', () => {
    expect(checkoutReturnOrigins({
      production: true,
      configuredOrigin: 'http://localhost:3001',
      requestOrigin: 'http://localhost:3001',
    })).toEqual(['http://localhost:3001'])
  })

  it('allows the authenticated campaign flow to return to its first-party offer page', () => {
    expect(validateCheckoutReturnUrl({
      rawUrl: 'https://scholarcal.com/offer/early-supporter?token=opaque-token',
      kind: 'cancel',
      allowedOrigins,
      additionalPathnames: ['/offer/early-supporter'],
    })).toBe('https://scholarcal.com/offer/early-supporter?token=opaque-token')

    expect(validateCheckoutReturnUrl({
      rawUrl: 'https://scholarcal.com/offer/another-campaign?token=opaque-token',
      kind: 'cancel',
      allowedOrigins,
      additionalPathnames: ['/offer/early-supporter'],
    })).toBeNull()
  })
})
