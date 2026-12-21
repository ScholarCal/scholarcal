export type SmsDeliverySettings = {
  phone_number?: string | null
  notify_sms?: boolean | null
  phone_verified_at?: string | null
  sms_opt_out_at?: string | null
  sms_opt_in_at?: string | null
}

export type SmsEligibility =
  | { canSend: true; phoneNumber: string }
  | {
      canSend: false
      code: 'PHONE_MISSING' | 'PHONE_INVALID' | 'OPTED_OUT' | 'PHONE_NOT_VERIFIED' | 'DISABLED'
      message: string
    }

export function evaluateSmsEligibility(settings: SmsDeliverySettings | null | undefined): SmsEligibility {
  const phone = String(settings?.phone_number ?? '').trim()
  if (!phone) return { canSend: false, code: 'PHONE_MISSING', message: 'No phone number configured' }
  if (!/^\+[1-9]\d{6,14}$/.test(phone)) {
    return { canSend: false, code: 'PHONE_INVALID', message: 'Phone number must be E.164 format' }
  }
  if (settings?.sms_opt_out_at) {
    return { canSend: false, code: 'OPTED_OUT', message: 'Recipient replied STOP and is opted out' }
  }
  if (!settings?.phone_verified_at) {
    return { canSend: false, code: 'PHONE_NOT_VERIFIED', message: 'Phone number has not been verified' }
  }
  if (settings?.notify_sms !== true) {
    return { canSend: false, code: 'DISABLED', message: 'SMS notifications are turned off' }
  }
  return { canSend: true, phoneNumber: phone }
}

function gsmFriendly(value: string) {
  return value
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/ /g, ' ')
    .replace(/[•·]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * GSM 03.38 basic alphabet. One character outside it forces the whole message
 * into UCS-2, which drops the single-segment budget from 160 to 70 — so a
 * length-based budget silently bills three segments for the same words.
 *
 * Mirrors lib/notifications/smsMessage.ts. The two cannot share a module
 * (Deno edge runtime vs. Node), so lib/notifications/smsParity.test.ts pins
 * them to identical behaviour instead.
 */
const GSM7_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?'
  + '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM7_EXTENDED = '^{}\\[~]|€'
const GSM7_BASIC_SET = new Set(GSM7_BASIC)
const GSM7_EXTENDED_SET = new Set(GSM7_EXTENDED)

export function smsIsGsm7(text: string): boolean {
  for (const char of text) {
    if (!GSM7_BASIC_SET.has(char) && !GSM7_EXTENDED_SET.has(char)) return false
  }
  return true
}

/** Billable length: GSM-7 extended characters cost two positions each. */
export function smsBillableLength(text: string): number {
  if (!smsIsGsm7(text)) {
    return [...text].reduce((total, char) => total + ((char.codePointAt(0) ?? 0) > 0xffff ? 2 : 1), 0)
  }
  return [...text].reduce((total, char) => total + (GSM7_EXTENDED_SET.has(char) ? 2 : 1), 0)
}

const ELLIPSIS = '...'

function truncate(value: string, budget: number) {
  if (smsBillableLength(value) <= budget) return value
  const target = Math.max(0, budget - ELLIPSIS.length)

  // Accumulate by billable length, not index: an index slice overshoots when
  // a character costs two positions, which is how a "160-char" message
  // becomes two segments.
  let cut = ''
  for (const char of value) {
    if (smsBillableLength(cut + char) > target) break
    cut += char
  }

  const wordBoundary = cut.lastIndexOf(' ')
  if (wordBoundary > target * 0.6) cut = cut.slice(0, wordBoundary)
  return `${cut.trimEnd()}${ELLIPSIS}`
}

/** Brand and bound reminder messages before handing them to Twilio. */
export function composeReminderSms(input: {
  title: string
  body: string
  url?: string | null
  includeOptOut?: boolean
}) {
  const title = gsmFriendly(input.title)
  const body = gsmFriendly(input.body)
  // Do not repeat the brand when the title already carries it.
  const prefix = title.toLowerCase().startsWith('scholarcal')
    ? title
    : `ScholarCal: ${title}`
  const url = input.url?.trim() || ''
  const suffixParts = [
    ...(url ? [url] : []),
    ...(input.includeOptOut ? ['Reply STOP to opt out.'] : []),
  ]
  const suffix = suffixParts.length ? `\n${suffixParts.join('\n')}` : ''
  const separator = body ? ' - ' : ''

  // Budget against the real single-segment capacity for this message's
  // encoding, probed with everything present so a UCS-2 character anywhere
  // shrinks the body rather than adding a segment.
  const singleSegment = smsIsGsm7(`${prefix}${separator}${body}${suffix}`) ? 160 : 70
  const bodyBudget = singleSegment
    - smsBillableLength(prefix)
    - smsBillableLength(separator)
    - smsBillableLength(suffix)

  // A title longer than the whole segment leaves no room for anything. Trim
  // the title rather than emitting a message that overflows into a second
  // segment — dropping the body is the cheaper loss, and the opt-out notice
  // has to survive either way.
  if (bodyBudget <= 0) {
    const titleBudget = Math.max(8, singleSegment - smsBillableLength(suffix))
    return `${truncate(prefix, titleBudget)}${suffix}`
  }

  return `${prefix}${separator}${truncate(body, bodyBudget)}${suffix}`
}
