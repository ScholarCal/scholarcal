/**
 * Proving that a user controls the phone number they typed.
 *
 * Without this the consent gate in smsConsent.ts can never open, which is
 * deliberate: `phone_verified_at` starts NULL for everyone, so nothing sends
 * until a human completes this flow. It is also what carriers ask about during
 * A2P 10DLC registration — "how do you capture consent" has to have an answer
 * more convincing than "the user typed it into a box".
 *
 * Pure functions plus an explicit state transition, so the rules are testable
 * without a database, a Twilio account, or a clock.
 */

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

/** Long enough to resist guessing within the attempt limit, short enough to type. */
const CODE_DIGITS = 6

export const VERIFICATION_TTL_MINUTES = 10

/** Keep one authenticated account from turning the verification route into an SMS blaster. */
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60

/**
 * Attempts allowed before the code is burned.
 *
 * Six digits is a million combinations, but a code that never locks out turns
 * into an offline guessing target for anyone who can call the confirm endpoint.
 */
export const MAX_VERIFICATION_ATTEMPTS = 5

export function generateVerificationCode(): string {
  return String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0')
}

/**
 * Hash a code for storage.
 *
 * Keyed with the user id so the same code issued to two people produces two
 * different hashes, and with a server secret where one is configured, so a
 * database leak alone does not let an attacker precompute the (very small)
 * space of six-digit codes.
 */
export function hashVerificationCode(code: string, userId: string): string {
  const secret = process.env.PHONE_VERIFICATION_SECRET
    ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) {
    // A fixed fallback would turn a database leak into an offline six-digit
    // brute-force exercise. Verification is unavailable until the server has
    // a real secret; it must never silently become weaker.
    throw new Error('Phone verification secret is not configured')
  }
  return createHmac('sha256', secret).update(`${userId}:${code}`).digest('hex')
}

/**
 * Seconds until another code may be sent for the current challenge.
 *
 * `expires_at` is already persisted, so its issue time is the expiry minus the
 * fixed TTL. Reusing it avoids adding a second timestamp solely for throttling.
 */
export function verificationResendWaitSeconds(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): number {
  if (!expiresAt) return 0
  const expiryMs = Date.parse(expiresAt)
  if (!Number.isFinite(expiryMs)) return 0
  const issuedMs = expiryMs - VERIFICATION_TTL_MINUTES * 60_000
  const availableMs = issuedMs + VERIFICATION_RESEND_COOLDOWN_SECONDS * 1_000
  return Math.max(0, Math.ceil((availableMs - now.getTime()) / 1_000))
}

/** Constant-time comparison; a length mismatch is a mismatch, not a throw. */
export function verificationCodeMatches(
  storedHash: string | null | undefined,
  code: string,
  userId: string,
): boolean {
  if (!storedHash) return false
  const candidate = hashVerificationCode(code, userId)
  const left = Buffer.from(candidate, 'utf8')
  const right = Buffer.from(storedHash, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export type VerificationChallenge = {
  code: string
  patch: {
    phone_verification_code_hash: string
    phone_verification_expires_at: string
    phone_verification_attempts: number
  }
}

/**
 * Build a fresh challenge. The caller sends `code` by SMS and persists `patch`;
 * the code itself is never stored.
 */
export function createVerificationChallenge(
  userId: string,
  now: Date = new Date(),
): VerificationChallenge {
  const code = generateVerificationCode()
  return {
    code,
    patch: {
      phone_verification_code_hash: hashVerificationCode(code, userId),
      phone_verification_expires_at: new Date(now.getTime() + VERIFICATION_TTL_MINUTES * 60_000).toISOString(),
      phone_verification_attempts: 0,
    },
  }
}

export type VerificationRow = {
  phone_verification_code_hash?: string | null
  phone_verification_expires_at?: string | null
  phone_verification_attempts?: number | null
}

export type VerificationOutcome =
  | {
    status: 'verified'
    patch: {
      phone_verified_at: string
      sms_opt_in_at: string
      sms_opt_out_at: null
      phone_verification_code_hash: null
      phone_verification_expires_at: null
      phone_verification_attempts: number
    }
  }
  | {
    status: 'mismatch'
    attemptsRemaining: number
    patch: { phone_verification_attempts: number }
  }
  | { status: 'expired' | 'no_challenge' | 'too_many_attempts' }

/**
 * Apply a submitted code to the stored challenge.
 *
 * Returns the exact column patch to persist rather than writing anything, so
 * the decision is testable in isolation and the route stays a thin adapter
 * over it. Success also records opt-in and clears any prior opt-out: the user
 * just actively asked for messages on this number.
 */
export function confirmVerificationCode(input: {
  row: VerificationRow | null | undefined
  code: string
  userId: string
  now?: Date
}): VerificationOutcome {
  const now = input.now ?? new Date()
  const row = input.row

  if (!row?.phone_verification_code_hash || !row?.phone_verification_expires_at) {
    return { status: 'no_challenge' }
  }

  const attempts = Number(row.phone_verification_attempts ?? 0)
  if (attempts >= MAX_VERIFICATION_ATTEMPTS) return { status: 'too_many_attempts' }

  const expiresAt = Date.parse(row.phone_verification_expires_at)
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return { status: 'expired' }

  if (!verificationCodeMatches(row.phone_verification_code_hash, input.code, input.userId)) {
    const nextAttempts = attempts + 1
    return {
      status: 'mismatch',
      attemptsRemaining: Math.max(0, MAX_VERIFICATION_ATTEMPTS - nextAttempts),
      patch: { phone_verification_attempts: nextAttempts },
    }
  }

  const nowIso = now.toISOString()
  return {
    status: 'verified',
    patch: {
      phone_verified_at: nowIso,
      sms_opt_in_at: nowIso,
      sms_opt_out_at: null,
      phone_verification_code_hash: null,
      phone_verification_expires_at: null,
      phone_verification_attempts: 0,
    },
  }
}

/** The message body carrying a code. Kept short so it is one SMS segment. */
export function verificationMessage(code: string): string {
  return `${code} is your ScholarCal verification code. It expires in ${VERIFICATION_TTL_MINUTES} minutes. Reply STOP to opt out.`
}
