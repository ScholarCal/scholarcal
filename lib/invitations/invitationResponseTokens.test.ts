import { describe, expect, it } from 'vitest'
import {
  invitationRateLimitDigest,
  invitationResponseSchema,
  invitationResponseUrl,
  requestIp,
} from './invitationResponseTokens'

describe('invitation response token helpers', () => {
  it('TC-IRT-01: builds an encoded response path on the configured origin', () => {
    expect(invitationResponseUrl('abc_123-XYZ', 'https://scholarcal.com/ignored'))
      .toBe('https://scholarcal.com/i/abc_123-XYZ')
  })

  it('TC-IRT-02: falls back to the production origin for an unsafe scheme', () => {
    expect(invitationResponseUrl('token', 'javascript:alert(1)'))
      .toBe('https://scholarcal.com/i/token')
  })

  it('TC-IRT-03: validates exactly the three supported responses', () => {
    for (const response of ['accept', 'decline', 'reschedule']) {
      expect(invitationResponseSchema.safeParse({ token: 'token', response }).success).toBe(true)
    }
    expect(invitationResponseSchema.safeParse({ token: 'token', response: 'yes' }).success).toBe(false)
  })

  it('TC-IRT-04: produces stable, secret-scoped 64-character digests', () => {
    const first = invitationRateLimitDigest('bearer-or-ip', 'secret-a')
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(invitationRateLimitDigest('bearer-or-ip', 'secret-a')).toBe(first)
    expect(invitationRateLimitDigest('bearer-or-ip', 'secret-b')).not.toBe(first)
  })

  it('TC-IRT-05: trusts the first proxy address and never the appended chain', () => {
    const request = new Request('https://scholarcal.com', {
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.2' },
    })
    expect(requestIp(request)).toBe('203.0.113.9')
  })
})
