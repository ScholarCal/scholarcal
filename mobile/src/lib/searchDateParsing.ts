/**
 * Whether a search box's text looks like someone typing a date rather than a
 * title, so the search sheet can offer "go to that date" instead of (or
 * alongside) a title search.
 *
 * `Date.parse` alone is too lenient for this: it happily turns "Room 204" or
 * "COP 303" into a valid (nonsense) date, and this app's own event titles are
 * full of exactly that shape ("HW 1.2", "Lab 1", course codes). So a
 * candidate must first match one of a few explicit date shapes — numeric
 * slash/ISO dates, or a month name plus a day number — before `Date.parse`
 * is trusted to turn it into an actual date.
 */
const MONTH_NAMES = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'

const DATE_SHAPE_PATTERNS = [
  // 9/21, 9/21/2026, 09-21-2026
  /^\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?$/i,
  // 2026-09-21
  /^\d{4}-\d{1,2}-\d{1,2}$/i,
  // Sep 21, September 21st, Sep 21 2026, Sep 21, 2026
  new RegExp(`^(?:${MONTH_NAMES})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?$`, 'i'),
  // 21 Sep, 21 September 2026
  new RegExp(`^\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES})\\.?(?:,?\\s+\\d{4})?$`, 'i'),
]

export function parseSearchDate(input: string): Date | null {
  const trimmed = input.trim()
  if (!DATE_SHAPE_PATTERNS.some((pattern) => pattern.test(trimmed))) return null
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}
