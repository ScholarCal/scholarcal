/**
 * "Join me on ScholarCal" links, and crediting the person who shared one.
 *
 * The service holds the rules; storage sits behind `ReferralRepository` so the
 * rules are testable without a database and the Supabase adapter stays dumb.
 */

export interface ReferralRepository {
  findCodeForUser(userId: string): Promise<string | null>
  /** Resolves false when the code or the user already has a row (unique violation). */
  insertCode(userId: string, code: string): Promise<boolean>
  findUserForCode(code: string): Promise<string | null>
  hasBeenReferred(referredUserId: string): Promise<boolean>
  /** Resolves false when the referred user already has a referral (unique violation). */
  insertReferral(referrerUserId: string, referredUserId: string): Promise<boolean>
  countReferrals(referrerUserId: string): Promise<number>
}

export type AttributionOutcome =
  | 'attributed'
  | 'invalid_code'
  | 'unknown_code'
  | 'self_referral'
  | 'existing_account'
  | 'already_referred'

/** Unambiguous characters only: no 0/O, 1/I/L. People read these aloud. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const REFERRAL_CODE_LENGTH = 8
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`)

/**
 * How old an account can be and still count as "signed up from this link".
 * The callback runs on every sign-in, and an existing user who clicks a friend's
 * link and signs in again did not join because of it.
 */
export const NEW_ACCOUNT_WINDOW_MS = 60 * 60 * 1000

export function randomReferralCode(): string {
  const bytes = new Uint8Array(REFERRAL_CODE_LENGTH)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')
}

/** Normalise user input (lowercase, stray whitespace) or return null if it cannot be a code. */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const code = raw.trim().toUpperCase()
  return CODE_PATTERN.test(code) ? code : null
}

export class ReferralService {
  constructor(
    private readonly repository: ReferralRepository,
    private readonly generateCode: () => string = randomReferralCode,
    private readonly now: () => number = Date.now,
  ) {}

  /** The user's code, created on first request. Safe to call concurrently. */
  async getOrCreateCode(userId: string): Promise<string> {
    const existing = await this.repository.findCodeForUser(userId)
    if (existing) return existing

    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (await this.repository.insertCode(userId, this.generateCode())) {
        const created = await this.repository.findCodeForUser(userId)
        if (created) return created
      }
      // A conflict is either a code collision (try another) or a parallel
      // request that already created this user's code (use that one).
      const raced = await this.repository.findCodeForUser(userId)
      if (raced) return raced
    }
    throw new Error('Could not create a referral code. Try again.')
  }

  async attribute(
    rawCode: string | null | undefined,
    user: { id: string; createdAt: string | null | undefined },
  ): Promise<AttributionOutcome> {
    const code = normalizeReferralCode(rawCode)
    if (!code) return 'invalid_code'

    const createdAt = user.createdAt ? Date.parse(user.createdAt) : Number.NaN
    if (Number.isNaN(createdAt) || this.now() - createdAt > NEW_ACCOUNT_WINDOW_MS) return 'existing_account'

    const referrer = await this.repository.findUserForCode(code)
    if (!referrer) return 'unknown_code'
    if (referrer === user.id) return 'self_referral'
    if (await this.repository.hasBeenReferred(user.id)) return 'already_referred'

    return (await this.repository.insertReferral(referrer, user.id)) ? 'attributed' : 'already_referred'
  }

  joinedCount(userId: string): Promise<number> {
    return this.repository.countReferrals(userId)
  }
}
