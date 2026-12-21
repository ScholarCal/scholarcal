/**
 * Composing the text of an SMS.
 *
 * Split from delivery because they fail for unrelated reasons and change on
 * unrelated schedules: `deliverSms.ts` cares about Twilio credentials and HTTP,
 * this cares about characters and cost. Keeping them apart means the wording
 * rules are testable with no network and no account.
 *
 * Cost is the reason this is not just string concatenation. SMS bills per
 * *segment*, not per message: 160 characters if the whole body fits GSM-7,
 * but only 70 if a single character forces UCS-2 — and one curly apostrophe or
 * em dash from a copy-pasted event title is enough to do that. A reminder that
 * silently costs three segments instead of one is a 3x bill for the same words.
 */

/**
 * The GSM 03.38 basic alphabet. Anything outside it forces the whole message
 * into UCS-2 and more than halves the per-segment budget.
 */
const GSM7_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?'
  + '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'

/** These cost two GSM-7 characters each (escape + char). */
const GSM7_EXTENDED = '^{}\\[~]|€'

const GSM7_BASIC_SET = new Set(GSM7_BASIC)
const GSM7_EXTENDED_SET = new Set(GSM7_EXTENDED)

export type SmsEncoding = 'GSM-7' | 'UCS-2'

export function smsEncoding(text: string): SmsEncoding {
  for (const char of text) {
    if (!GSM7_BASIC_SET.has(char) && !GSM7_EXTENDED_SET.has(char)) return 'UCS-2'
  }
  return 'GSM-7'
}

/** Billable length: GSM-7 extended characters occupy two positions. */
export function smsLength(text: string): number {
  if (smsEncoding(text) === 'UCS-2') {
    // UCS-2 bills per 16-bit code unit, so astral characters (most emoji)
    // count as two.
    return [...text].reduce((total, char) => total + (char.codePointAt(0)! > 0xffff ? 2 : 1), 0)
  }
  return [...text].reduce((total, char) => total + (GSM7_EXTENDED_SET.has(char) ? 2 : 1), 0)
}

export function smsSegments(text: string): number {
  const length = smsLength(text)
  if (length === 0) return 0
  const encoding = smsEncoding(text)
  const single = encoding === 'GSM-7' ? 160 : 70
  const concatenated = encoding === 'GSM-7' ? 153 : 67
  return length <= single ? 1 : Math.ceil(length / concatenated)
}

/**
 * Replace the typographic characters that most often force UCS-2.
 *
 * Applied only to text we generate or interpolate from user content — it is a
 * cost optimization, not censorship, and it never touches a URL.
 */
export function toGsmFriendly(text: string): string {
  return text
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/ /g, ' ')
    .replace(/[•·]/g, '-')
}

const ELLIPSIS = '...'

/**
 * Truncate to a billable budget, on a word boundary where possible.
 *
 * Accumulates by `smsLength` rather than slicing by index: a GSM-7 extended
 * character costs two positions and an astral character two code units, so an
 * index-based slice can overshoot the budget and silently add a segment — the
 * exact cost bug this module exists to prevent. The ellipsis is reserved from
 * the budget before filling, not appended after it.
 */
function truncate(text: string, budget: number): string {
  if (smsLength(text) <= budget) return text
  const target = Math.max(0, budget - smsLength(ELLIPSIS))

  let cut = ''
  for (const char of text) {
    if (smsLength(cut + char) > target) break
    cut += char
  }

  const lastSpace = cut.lastIndexOf(' ')
  if (lastSpace > target * 0.6) cut = cut.slice(0, lastSpace)
  return `${cut.trimEnd()}${ELLIPSIS}`
}

export type ComposedSms = {
  text: string
  segments: number
  encoding: SmsEncoding
  truncated: boolean
}

export type ComposeSmsInput = {
  title: string
  body: string
  /** Every carrier-facing message identifies its sender. Defaults to ScholarCal. */
  brand?: string
  /** Appended verbatim; never rewritten, so links stay clickable. */
  url?: string | null
  /**
   * Append "Reply STOP to opt out". Required on the first message to a
   * recipient and periodically after; the caller owns that cadence because
   * only it knows what has already been sent.
   */
  includeOptOut?: boolean
  /**
   * Stay within this many segments, trimming the body to fit. Defaults to 1 —
   * reminders are short by nature and a multi-segment reminder is usually a
   * formatting mistake rather than a genuinely long message.
   */
  maxSegments?: number
}

const OPT_OUT_NOTICE = 'Reply STOP to opt out.'

/**
 * Build the message body.
 *
 * The title leads because SMS previews truncate hard, and the opt-out notice
 * and URL are protected from truncation — a message that loses its link or its
 * STOP instruction to a character budget has lost the two parts that were
 * legally or practically required.
 */
export function composeSms(input: ComposeSmsInput): ComposedSms {
  const maxSegments = Math.max(1, input.maxSegments ?? 1)
  const brand = toGsmFriendly(input.brand ?? 'ScholarCal').trim()
  const rawTitle = toGsmFriendly(input.title).trim()
  const title = brand && !rawTitle.toLowerCase().startsWith(brand.toLowerCase())
    ? `${brand}: ${rawTitle}`
    : rawTitle
  const body = toGsmFriendly(input.body).trim()
  const url = input.url?.trim() || ''

  const suffixParts = [
    ...(url ? [url] : []),
    ...(input.includeOptOut ? [OPT_OUT_NOTICE] : []),
  ]
  const suffix = suffixParts.length ? `\n${suffixParts.join('\n')}` : ''

  // Probe the encoding with everything present, so a UCS-2-forcing character
  // in the URL shrinks the body budget rather than silently adding a segment.
  const probe = `${title}: ${body}${suffix}`
  const encoding = smsEncoding(probe)
  const perSegment = encoding === 'GSM-7'
    ? (maxSegments === 1 ? 160 : 153)
    : (maxSegments === 1 ? 70 : 67)
  const budget = perSegment * maxSegments

  const fixedLength = smsLength(`${title}: ${suffix}`)
  const bodyBudget = budget - fixedLength

  let finalBody = body
  let truncated = false
  if (bodyBudget <= 0) {
    // Even the title does not fit. Trim the title instead of emitting a
    // message that is only punctuation and a link.
    const titleBudget = Math.max(8, budget - smsLength(suffix) - 3)
    const shortTitle = truncate(title, titleBudget)
    const text = `${shortTitle}${suffix}`
    return { text, segments: smsSegments(text), encoding: smsEncoding(text), truncated: true }
  }
  if (smsLength(body) > bodyBudget) {
    finalBody = truncate(body, bodyBudget)
    truncated = true
  }

  const text = `${title}: ${finalBody}${suffix}`
  return { text, segments: smsSegments(text), encoding: smsEncoding(text), truncated }
}
