/**
 * Whether this user may be sent an SMS right now.
 *
 * Three separate things have to be true, and conflating them is how people end
 * up messaging numbers they have no right to message:
 *
 *  1. The number is syntactically sendable (E.164).
 *  2. The user proved they control it (verification).
 *  3. The user asked for messages and has not since said STOP (consent).
 *
 * Carriers ask about (2) and (3) directly during A2P 10DLC registration, and
 * a STOP that keeps sending is the fastest way to lose a sending number. So
 * this is a pure predicate both the enqueue path and the dispatch path call —
 * queueing a job we already know cannot be delivered only moves the failure
 * later and burns a retry budget on it.
 */

import { isValidE164PhoneNumber } from './deliverSms'

export type SmsConsentRow = {
  phone_number?: string | null
  notify_sms?: boolean | null
  phone_verified_at?: string | null
  sms_opt_out_at?: string | null
}

export type SmsConsentState =
  | { canSend: true; phoneNumber: string }
  | { canSend: false; reason: SmsBlockReason }

export type SmsBlockReason =
  | 'no_phone_number'
  | 'invalid_phone_format'
  | 'phone_not_verified'
  | 'sms_disabled'
  | 'opted_out'

export const SMS_BLOCK_MESSAGES: Record<SmsBlockReason, string> = {
  no_phone_number: 'No phone number on file',
  invalid_phone_format: 'Phone number must be E.164 format (e.g. +16507194643)',
  phone_not_verified: 'Phone number has not been verified',
  sms_disabled: 'SMS notifications are turned off',
  opted_out: 'Recipient replied STOP and is opted out',
}

/**
 * Order matters: the most specific, most actionable reason wins, so a settings
 * page can tell the user the one thing to fix rather than the first thing that
 * happened to be checked.
 */
export function evaluateSmsConsent(row: SmsConsentRow | null | undefined): SmsConsentState {
  const phoneNumber = String(row?.phone_number ?? '').trim()

  if (!phoneNumber) return { canSend: false, reason: 'no_phone_number' }
  if (!isValidE164PhoneNumber(phoneNumber)) return { canSend: false, reason: 'invalid_phone_format' }
  // An opt-out is a standing instruction from the human and outranks the
  // account's own setting — re-enabling the toggle must not silently resume
  // messaging someone who replied STOP.
  if (row?.sms_opt_out_at) return { canSend: false, reason: 'opted_out' }
  if (!row?.phone_verified_at) return { canSend: false, reason: 'phone_not_verified' }
  if (row?.notify_sms !== true) return { canSend: false, reason: 'sms_disabled' }

  return { canSend: true, phoneNumber }
}

export function canSendSms(row: SmsConsentRow | null | undefined): boolean {
  return evaluateSmsConsent(row).canSend
}

/**
 * Whether a block is worth retrying.
 *
 * Every one of these is a state only the user can change, so a retry loop
 * would burn attempts against a condition no amount of waiting fixes.
 */
export function isPermanentSmsBlock(_reason: SmsBlockReason): boolean {
  return true
}

/** STOP keywords Twilio honours; mirrored so our own state agrees with theirs. */
const OPT_OUT_KEYWORDS = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit'])
const OPT_IN_KEYWORDS = new Set(['start', 'yes', 'unstop'])

export type InboundSmsIntent = 'opt_out' | 'opt_in' | 'help' | 'none'

/**
 * Classify an inbound SMS body.
 *
 * Twilio's Advanced Opt-Out already stops delivery at the carrier level, but
 * it does not tell our database, so without this the app keeps queueing jobs
 * that will never arrive and the user's settings keep claiming SMS is on.
 */
export function classifyInboundSms(body: string): InboundSmsIntent {
  const normalized = body.trim().toLowerCase().replace(/[^a-z]/g, '')
  if (!normalized) return 'none'
  if (OPT_OUT_KEYWORDS.has(normalized)) return 'opt_out'
  if (OPT_IN_KEYWORDS.has(normalized)) return 'opt_in'
  if (normalized === 'help' || normalized === 'info') return 'help'
  return 'none'
}

/**
 * What Twilio decided this message was, when it says so.
 *
 * With Advanced Opt-Out on, Twilio has already acted on the message before we
 * see it — it stopped delivery, or resumed it, and sent its own reply. It
 * reports that decision in `OptOutType`. Preferring that field over our own
 * parsing is what keeps the two sides in agreement: the keyword list is
 * configurable per Messaging Service and localizable, so a keyword Twilio
 * honours is not necessarily one `classifyInboundSms` knows about. Disagreeing
 * with Twilio here means a user whose delivery is blocked at the carrier but
 * whose settings still claim SMS is on.
 *
 * Body parsing stays as the fallback for the case Twilio does not classify —
 * an unrecognized message carries no `OptOutType` at all.
 */
export function resolveInboundSmsIntent(
  params: { OptOutType?: string | null; Body?: string | null } | null | undefined,
): InboundSmsIntent {
  switch (String(params?.OptOutType ?? '').trim().toUpperCase()) {
    case 'STOP':
      return 'opt_out'
    case 'START':
      return 'opt_in'
    case 'HELP':
      return 'help'
  }
  return classifyInboundSms(String(params?.Body ?? ''))
}
