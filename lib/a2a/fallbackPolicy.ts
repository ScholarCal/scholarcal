/**
 * Whether a dead agent-to-agent proposal may still fall back to email.
 *
 * It exists because of a real one: a proposal from 2 August, whose times had
 * passed and whose task expired on 5 August, sat unpolled for six weeks because
 * nothing ran the poller. The moment polling started, the task hit its expiry
 * branch and emailed the other person a meeting proposal for dates in the past.
 *
 * An email to another human is not retryable and cannot be recalled, so the
 * rules are deliberately conservative: send only while the proposal is still
 * something the recipient could say yes to.
 */

export type FallbackCandidate = { start_time: string | null | undefined }

export type FallbackDecision =
  | { send: true }
  | { send: false; reason: 'already_sent' | 'expired_long_ago' | 'times_passed' | 'not_proposed' | 'no_recipient' }

/** How long after expiry an email still makes sense. Beyond this the proposal is history. */
export const FALLBACK_GRACE_MS = 24 * 60 * 60 * 1000

export function shouldSendFallbackEmail(input: {
  emailFallbackSent: boolean
  expiresAt: string | null | undefined
  negotiationStatus: string | null | undefined
  candidates: FallbackCandidate[]
  recipientEmail: string | null | undefined
  now?: number
}): FallbackDecision {
  const now = input.now ?? Date.now()

  if (input.emailFallbackSent) return { send: false, reason: 'already_sent' }
  if (!input.recipientEmail) return { send: false, reason: 'no_recipient' }

  // Agreed, declined, or cancelled proposals have an answer already.
  if (input.negotiationStatus && input.negotiationStatus !== 'proposed') {
    return { send: false, reason: 'not_proposed' }
  }

  const expiresAt = input.expiresAt ? Date.parse(input.expiresAt) : Number.NaN
  if (!Number.isNaN(expiresAt) && now - expiresAt > FALLBACK_GRACE_MS) {
    return { send: false, reason: 'expired_long_ago' }
  }

  // Nobody can accept a time that has already happened.
  const offerable = input.candidates.some((candidate) => {
    const start = candidate.start_time ? Date.parse(candidate.start_time) : Number.NaN
    return !Number.isNaN(start) && start > now
  })
  if (!offerable) return { send: false, reason: 'times_passed' }

  return { send: true }
}
