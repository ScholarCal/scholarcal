import { afterEach, describe, expect, it } from 'vitest'
import { applyMobileCorsHeaders, isAllowedMobileOrigin, mobileCorsHeaders } from './mobileCors'

afterEach(() => {
  delete process.env.MOBILE_CORS_ORIGINS
})

describe('mobile CORS', () => {
  it('allows the packaged Capacitor iOS and Android origins', () => {
    expect(isAllowedMobileOrigin('capacitor://localhost')).toBe(true)
    expect(isAllowedMobileOrigin('https://localhost')).toBe(true)
  })

  it('allows explicitly configured local development origins', () => {
    process.env.MOBILE_CORS_ORIGINS = 'http://localhost:5173, http://10.0.2.2:5173'

    expect(isAllowedMobileOrigin('http://localhost:5173')).toBe(true)
    expect(isAllowedMobileOrigin('http://10.0.2.2:5173')).toBe(true)
  })

  it('does not reflect unrelated origins', () => {
    expect(mobileCorsHeaders('https://attacker.example')).toBeNull()
  })

  it('sets credentialed API CORS headers for an allowed origin', () => {
    const headers = new Headers()
    expect(applyMobileCorsHeaders(headers, 'capacitor://localhost')).toBe(true)
    expect(headers.get('Access-Control-Allow-Origin')).toBe('capacitor://localhost')
    expect(headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
    expect(headers.get('Access-Control-Allow-Headers')).toContain('Idempotency-Key')
    expect(headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })
})
