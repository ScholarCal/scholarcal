import { createHash, randomBytes } from 'node:crypto'

export const EARLY_SUPPORTER_CAMPAIGN_KEY = 'early_supporter_2026'
export const EARLY_SUPPORTER_PLAN_KEY = 'pro_monthly'
export const EARLY_SUPPORTER_MONTHLY_PRICE_CENTS = 399
export const EARLY_SUPPORTER_TRIAL_MONTHS = 2

/**
 * The campaign audience is account-bound. These accounts exercise publishing
 * and IDOR paths, so they must never receive a customer offer even if a future
 * audience-import job includes them.
 */
export const EARLY_SUPPORTER_EXCLUDED_EMAILS = new Set([
  'app-review@scholarcal.com',
  'chimera_idor_a@mailinator.com',
  'chimera_idor_b@mailinator.com',
  'chimera_idor_a2@mailinator.com',
  'testuserscholarcal@gmail.com',
])

export function normalizeCampaignEmail(value: string): string {
  return value.trim().toLowerCase()
}

export function isEarlySupporterExcluded(email: string | null | undefined): boolean {
  return email ? EARLY_SUPPORTER_EXCLUDED_EMAILS.has(normalizeCampaignEmail(email)) : false
}

/** A URL-safe opaque secret; only its SHA-256 digest is stored. */
export function createOfferToken(): string {
  return randomBytes(32).toString('base64url')
}

export function offerTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Adds calendar months while preserving the same local UTC clock time. When a
 * target month has fewer days (Jan 31 -> Mar), its last day is used rather than
 * quietly turning the promised two months into 60 days.
 */
export function addCalendarMonths(date: Date, months: number): Date {
  if (!Number.isInteger(months) || months < 0) throw new Error('months must be a non-negative integer')
  const result = new Date(date.getTime())
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

export function earlySupporterTrialEnd(acceptedAt: Date): Date {
  return addCalendarMonths(acceptedAt, EARLY_SUPPORTER_TRIAL_MONTHS)
}
