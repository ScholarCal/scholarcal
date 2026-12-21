import { beforeAll, describe, expect, it } from 'vitest'
import {
  MAX_VERIFICATION_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  confirmVerificationCode,
  createVerificationChallenge,
  generateVerificationCode,
  hashVerificationCode,
  verificationResendWaitSeconds,
  verificationCodeMatches,
  verificationMessage,
} from './phoneVerification'
import { smsSegments } from './smsMessage'

const USER = 'user-1'
const NOW = new Date('2026-08-03T12:00:00.000Z')

beforeAll(() => {
  process.env.PHONE_VERIFICATION_SECRET = 'test-only-phone-verification-secret'
})

describe('code generation and hashing', () => {
  it('TC-PV-01: generates a six-digit code, zero-padded', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateVerificationCode()).toMatch(/^\d{6}$/)
    }
  })

  it('TC-PV-02: never stores the code itself', () => {
    const challenge = createVerificationChallenge(USER, NOW)
    expect(JSON.stringify(challenge.patch)).not.toContain(challenge.code)
  })

  it('TC-PV-03: the same code hashes differently for different users', () => {
    expect(hashVerificationCode('123456', 'user-a')).not.toBe(hashVerificationCode('123456', 'user-b'))
  })

  it('TC-PV-04: matching is scoped to the user it was issued to', () => {
    const hash = hashVerificationCode('123456', 'user-a')
    expect(verificationCodeMatches(hash, '123456', 'user-a')).toBe(true)
    expect(verificationCodeMatches(hash, '123456', 'user-b')).toBe(false)
    expect(verificationCodeMatches(null, '123456', 'user-a')).toBe(false)
  })
})

describe('confirmVerificationCode', () => {
  function challengeRow(overrides: Record<string, unknown> = {}) {
    const { code, patch } = createVerificationChallenge(USER, NOW)
    return { code, row: { ...patch, ...overrides } }
  }

  it('TC-PV-05: accepts the right code and records verification plus opt-in', () => {
    const { code, row } = challengeRow()

    const outcome = confirmVerificationCode({ row, code, userId: USER, now: NOW })

    expect(outcome.status).toBe('verified')
    if (outcome.status !== 'verified') throw new Error('unreachable')
    expect(outcome.patch.phone_verified_at).toBe(NOW.toISOString())
    expect(outcome.patch.sms_opt_in_at).toBe(NOW.toISOString())
    // A prior opt-out is cleared: the user just actively asked for messages here.
    expect(outcome.patch.sms_opt_out_at).toBeNull()
    // The challenge is burned so the same code cannot be replayed.
    expect(outcome.patch.phone_verification_code_hash).toBeNull()
  })

  it('TC-PV-06: rejects a wrong code and counts the attempt', () => {
    const { row } = challengeRow()

    const outcome = confirmVerificationCode({ row, code: '000000', userId: USER, now: NOW })

    expect(outcome.status).toBe('mismatch')
    if (outcome.status !== 'mismatch') throw new Error('unreachable')
    expect(outcome.patch.phone_verification_attempts).toBe(1)
    expect(outcome.attemptsRemaining).toBe(MAX_VERIFICATION_ATTEMPTS - 1)
  })

  it('TC-PV-07: locks out after the attempt limit, even with the right code', () => {
    const { code, row } = challengeRow({ phone_verification_attempts: MAX_VERIFICATION_ATTEMPTS })

    expect(confirmVerificationCode({ row, code, userId: USER, now: NOW }).status)
      .toBe('too_many_attempts')
  })

  it('TC-PV-08: rejects an expired challenge', () => {
    const { code, row } = challengeRow()
    const later = new Date(NOW.getTime() + 11 * 60_000)

    expect(confirmVerificationCode({ row, code, userId: USER, now: later }).status).toBe('expired')
  })

  it('TC-PV-09: treats the expiry boundary as expired, not valid', () => {
    const { code, row } = challengeRow()
    const exactly = new Date(Date.parse(row.phone_verification_expires_at))

    expect(confirmVerificationCode({ row, code, userId: USER, now: exactly }).status).toBe('expired')
  })

  it('TC-PV-10: reports no challenge when none was issued', () => {
    expect(confirmVerificationCode({ row: null, code: '123456', userId: USER }).status)
      .toBe('no_challenge')
    expect(confirmVerificationCode({ row: {}, code: '123456', userId: USER }).status)
      .toBe('no_challenge')
  })

  it('TC-PV-11: a burned challenge cannot be reused', () => {
    const { code, row } = challengeRow()
    const first = confirmVerificationCode({ row, code, userId: USER, now: NOW })
    expect(first.status).toBe('verified')
    if (first.status !== 'verified') throw new Error('unreachable')

    // Replaying against the post-success state finds no challenge.
    const replayed = confirmVerificationCode({
      row: { ...row, ...first.patch },
      code,
      userId: USER,
      now: NOW,
    })
    expect(replayed.status).toBe('no_challenge')
  })
})

describe('verificationMessage', () => {
  it('TC-PV-12: fits a single SMS segment and carries the opt-out notice', () => {
    const text = verificationMessage('123456')
    expect(smsSegments(text)).toBe(1)
    expect(text).toContain('123456')
    expect(text).toContain('STOP')
  })
})

describe('verification resend throttling', () => {
  it('TC-PV-13: blocks a resend for the configured cooldown', () => {
    const challenge = createVerificationChallenge(USER, NOW)
    expect(verificationResendWaitSeconds(challenge.patch.phone_verification_expires_at, NOW))
      .toBe(VERIFICATION_RESEND_COOLDOWN_SECONDS)
  })

  it('TC-PV-14: allows a resend after the cooldown without waiting for expiry', () => {
    const challenge = createVerificationChallenge(USER, NOW)
    const afterCooldown = new Date(NOW.getTime() + (VERIFICATION_RESEND_COOLDOWN_SECONDS + 1) * 1_000)
    expect(verificationResendWaitSeconds(challenge.patch.phone_verification_expires_at, afterCooldown))
      .toBe(0)
  })
})
