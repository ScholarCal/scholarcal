/**
 * Deterministic multi-event parsing for the assistant.
 *
 * Extracted from app/api/assistant/schedule/route.ts because it runs *before*
 * the LLM and takes priority over it — when this returns a workflow, the model
 * is never consulted. That makes it the highest-leverage code in the scheduling
 * path and it had no test coverage at all, which is how it shipped reading
 * "i need 6-7 hours for my CEN homework" as an 06:00-07:00 event titled
 * "I Need".
 */

export type DeterministicMultiEventWorkflow = {
  action: 'workflow'
  steps: Array<{
    action: 'create_event'
    params: { title: string; date: string; start_time: string; end_time: string; timezone?: string }
  }>
}

export function parseClockToken(
  token: string,
  context: string,
  /**
   * Meridiem carried by the *other* end of the same range. In "6-8pm" the
   * start has no am/pm of its own, but the range plainly means 6pm-8pm — the
   * start used to fall through to context sniffing and resolve to 06:00,
   * turning a two-hour evening event into a fourteen-hour one.
   */
  inheritedMeridiem?: 'am' | 'pm' | null,
): { hour: number; minute: number } | null {
  const raw = token.trim().toLowerCase()
  const m = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!m) return null

  let hour = Number(m[1])
  const minute = Number(m[2] ?? '0')
  const meridiem = m[3] ?? inheritedMeridiem ?? undefined

  if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || hour > 12 || minute < 0 || minute > 59) {
    return null
  }

  if (meridiem === 'am') {
    if (hour === 12) hour = 0
  } else if (meridiem === 'pm') {
    if (hour !== 12) hour += 12
  } else {
    const lowerContext = context.toLowerCase()
    const eveningHint = /(evening|tonight|night|pm\b)/.test(lowerContext)
    if (eveningHint && hour < 12) hour += 12
    if (!eveningHint && hour === 12) hour = 12 // noon by default
  }

  return { hour, minute }
}

/**
 * Quoted spans are literal titles ("Research, Outreach and Sales"), so the
 * list splitters must never cut inside them. Single quotes only count when
 * they open after whitespace/punctuation and close before it, so apostrophes
 * ("Ethan's") are left alone.
 */
const QUOTED_SPAN = /"[^"\n]*"|\u201c[^\u201d\n]*\u201d|\u2018[^\u2019\n]*\u2019|(?<=^|[\s(:])'[^'\n]+'(?=$|[\s.,;:!?)])/g
const MASK = /\u0000(\d+)\u0000/g

/** The separators the assistant's multi-item heuristics split a request on. */
export const SCHEDULING_SEGMENT_SEPARATOR = /\s*(?:,|;|\band\b|\balso\b|\bthen\b)\s*/i

/** Replace quoted spans with opaque placeholders; `restore` puts them back. */
export function maskQuotedSpans(message: string): { masked: string; restore: (text: string) => string } {
  const spans: string[] = []
  const masked = message.replace(QUOTED_SPAN, (span) => {
    spans.push(span)
    return `\u0000${spans.length - 1}\u0000`
  })
  return { masked, restore: (text) => text.replace(MASK, (_, index: string) => spans[Number(index)] ?? '') }
}

/**
 * Split a multi-item request into item segments without breaking quoted
 * titles. An "&" is never a separator: "Research & Outreach" is one item.
 */
export function splitSchedulingSegments(message: string, separator: RegExp = SCHEDULING_SEGMENT_SEPARATOR): string[] {
  const { masked, restore } = maskQuotedSpans(message)
  return masked.split(separator).map(restore)
}

/** The first quoted span's inner text, if the segment names its title explicitly. */
function quotedTitle(segment: string): string | null {
  const match = segment.match(QUOTED_SPAN)
  if (!match) return null
  const inner = match[0].slice(1, -1).replace(/\s+/g, ' ').trim()
  return inner.length > 0 ? inner : null
}

export function inferTitleFromSegment(segment: string, index: number): string {
  const explicit = quotedTitle(segment)
  if (explicit) return explicit.slice(0, 80)

  const cleaned = segment
    // Strip common preamble/filler phrases first (order matters — longer phrases before short words)
    .replace(/\b(schedule|book|add|create|set up|we are trying to have|i need to study|i need to|need to|want to|going to|trying to|plan to|let'?s have|let'?s|can you|could you|please)\b/gi, ' ')
    // Strip time/context references
    .replace(/\b(later today|today|tonight|tomorrow|this evening|this morning|in the evening|in the morning|around|from|until|after that|and then|also|then)\b/gi, ' ')
    // Strip articles and conjunctions
    .replace(/\b(a|an|the|some|my|our|for)\b/gi, ' ')
    // Strip leading/trailing punctuation and commas
    .replace(/^[\s,;:–\-]+|[\s,;:–\-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (cleaned.length > 2) {
    // Title case: capitalize first letter of each word
    const titled = cleaned.replace(/\b\w/g, c => c.toUpperCase())
    return titled.slice(0, 80)
  }
  return `Event ${index + 1}`
}

/** "6-7 hours", "2-3 hrs", "30-45 minutes" — a quantity, not a clock range. */
const DURATION_UNIT_FOLLOWS = /^\s*(hours?|hrs?|h|minutes?|mins?)\b/i

/**
 * A bare "6-7" could be a clock range or a count of hours. Only treat it as a
 * clock range when at least one end says so with am/pm or a colon.
 */
function looksLikeClockRange(startRaw: string, endRaw: string): boolean {
  const explicit = (token: string) => /(am|pm)/i.test(token) || token.includes(':')
  return explicit(startRaw) || explicit(endRaw)
}

/**
 * This fast parser can only place a flat list of clock ranges on `today`.
 * If the request names any other date or describes a recurrence, claiming it
 * here would silently discard that placement information. Leave those richer
 * requests to the full scheduling parser instead.
 */
function hasDateOrRecurrenceCue(message: string): boolean {
  const dateOrRecurrenceCue = new RegExp(
    String.raw`\b(?:` +
      String.raw`\d{4}-\d{2}-\d{2}` +
      String.raw`|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?` +
      String.raw`|tomorrow|yesterday` +
      String.raw`|(?:next|last|this)\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)` +
      String.raw`|(?:on|every)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?` +
      String.raw`|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?` +
      String.raw`|daily|weekly|monthly|recurring|recurs|through|until` +
      String.raw`)\b`,
    'i',
  )

  return dateOrRecurrenceCue.test(message)
}

export function inferMultiEventWorkflowFromMessage(message: string, today: string, timezone: string): DeterministicMultiEventWorkflow | null {
  if (hasDateOrRecurrenceCue(message)) return null

  const rangeRegex = /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/gi
  const ranges: Array<{ startRaw: string; endRaw: string; index: number; matchLength: number }> = []

  let match: RegExpExecArray | null
  while ((match = rangeRegex.exec(message)) !== null) {
    const after = message.slice(match.index + match[0].length)

    // "i need 6-7 hours for my CEN homework" used to match here, become
    // 06:00-07:00, and take the words before it as a title — producing an event
    // literally called "I Need". A duration is not a time.
    if (DURATION_UNIT_FOLLOWS.test(after)) continue

    // Ambiguous bare numbers ("2-3") are left to the model, which can read the
    // surrounding sentence. This parser runs *before* the LLM and wins outright,
    // so it must only claim inputs it can be sure about.
    if (!looksLikeClockRange(match[1], match[2])) continue

    ranges.push({ startRaw: match[1], endRaw: match[2], index: match.index, matchLength: match[0].length })
  }

  if (ranges.length < 2) return null

  const steps: DeterministicMultiEventWorkflow['steps'] = []

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i]
    // Slice from end of previous time range to start of current one
    const segmentStart = i === 0 ? 0 : (ranges[i - 1].index + ranges[i - 1].matchLength)
    const segment = message.slice(segmentStart, r.index)
    const endMeridiemMatch = /(am|pm)/i.exec(r.endRaw)
    const endMeridiem = endMeridiemMatch
      ? (endMeridiemMatch[1].toLowerCase() as 'am' | 'pm')
      : null
    // "6-8pm" means 18:00-20:00, so the start inherits the end's meridiem.
    const start = parseClockToken(r.startRaw, segment, endMeridiem)
    const end = parseClockToken(r.endRaw, segment)
    if (!start || !end) continue

    let startHour = start.hour
    let endHour = end.hour
    if (endHour < startHour || (endHour === startHour && end.minute <= start.minute)) {
      endHour += 12
    }
    if (endHour >= 24) endHour -= 24

    const startStr = `${String(startHour).padStart(2, '0')}:${String(start.minute).padStart(2, '0')}`
    const endStr = `${String(endHour).padStart(2, '0')}:${String(end.minute).padStart(2, '0')}`

    steps.push({
      action: 'create_event',
      params: {
        title: inferTitleFromSegment(segment, i),
        date: today,
        start_time: startStr,
        end_time: endStr,
        timezone,
      },
    })
  }

  if (steps.length < 2) return null
  return { action: 'workflow', steps }
}
