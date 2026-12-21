import { describe, expect, it } from 'vitest'
import { shouldSendFallbackEmail } from './fallbackPolicy'

const NOW = Date.parse('2026-09-17T05:44:00.000Z')
const inHours = (hours: number) => new Date(NOW + hours * 3600_000).toISOString()

const live = {
  emailFallbackSent: false,
  expiresAt: inHours(48),
  negotiationStatus: 'proposed',
  candidates: [{ start_time: inHours(30) }],
  recipientEmail: 'guest@example.com',
  now: NOW,
}

describe('shouldSendFallbackEmail', () => {
  it('TC-A2A-F1: emails while the proposal is still answerable', () => {
    expect(shouldSendFallbackEmail(live)).toEqual({ send: true })
  })

  it('TC-A2A-F2: never emails a proposal that expired weeks ago', () => {
    // The Hanna case: created 2 August, expired 5 August, first polled 17 September.
    expect(shouldSendFallbackEmail({
      ...live,
      expiresAt: '2026-08-05T23:52:53.921Z',
      candidates: [{ start_time: '2026-08-04T21:00:00.000Z' }],
    })).toEqual({ send: false, reason: 'expired_long_ago' })
  })

  it('TC-A2A-F3: never offers times that have already passed', () => {
    expect(shouldSendFallbackEmail({ ...live, candidates: [{ start_time: inHours(-3) }] }))
      .toEqual({ send: false, reason: 'times_passed' })
    expect(shouldSendFallbackEmail({ ...live, candidates: [] }))
      .toEqual({ send: false, reason: 'times_passed' })
  })

  it('TC-A2A-F4: stays quiet once the proposal has an answer', () => {
    for (const status of ['agreed', 'declined', 'cancelled', 'expired']) {
      expect(shouldSendFallbackEmail({ ...live, negotiationStatus: status }).send).toBe(false)
    }
  })

  it('TC-A2A-F5: sends at most once, and never without a recipient', () => {
    expect(shouldSendFallbackEmail({ ...live, emailFallbackSent: true })).toEqual({ send: false, reason: 'already_sent' })
    expect(shouldSendFallbackEmail({ ...live, recipientEmail: null })).toEqual({ send: false, reason: 'no_recipient' })
  })

  it('TC-A2A-F6: a recent expiry inside the grace window still reaches the guest', () => {
    expect(shouldSendFallbackEmail({ ...live, expiresAt: inHours(-2) })).toEqual({ send: true })
  })
})
