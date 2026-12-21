/**
 * Getting someone from "my school uses Canvas" to a pasted feed URL.
 *
 * Canvas lives at a different address for every school (canvas.fau.edu,
 * school.instructure.com, …), and people paste whatever they have: a bare
 * domain, their dashboard URL, or a calendar URL with a `#view_name=month`
 * fragment. Pure so both the parsing and the "is this the feed link or just
 * the calendar page" check can be tested without a browser.
 */

function parseLooseUrl(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    // A real host has a dot: "canvas" alone is a typo, not a school.
    if (!url.hostname.includes('.')) return null
    return url
  } catch {
    return null
  }
}

/** The school's Canvas calendar page, from whatever Canvas address was typed. */
export function canvasCalendarPageUrl(input: string): string | null {
  const url = parseLooseUrl(input)
  return url ? `https://${url.host}/calendar` : null
}

export type CanvasFeedLinkCheck =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'not_a_url' | 'calendar_page' }

/**
 * Is this the Calendar Feed link rather than something near it?
 *
 * The common mistake is pasting the calendar page's own address from the
 * browser bar, which is HTML and never syncs. That gets its own reason so
 * the message can say exactly where the right link is.
 */
export function checkCanvasFeedLink(input: string): CanvasFeedLinkCheck {
  if (!input.trim()) return { ok: false, reason: 'empty' }
  const trimmed = input.trim().replace(/^webcal:\/\//i, 'https://')
  const url = parseLooseUrl(trimmed)
  if (!url) return { ok: false, reason: 'not_a_url' }
  if (/^\/calendar\/?$/.test(url.pathname) || (url.pathname === '/' && url.hash)) {
    return { ok: false, reason: 'calendar_page' }
  }
  return { ok: true, url: url.toString() }
}

/**
 * The school's Canvas host, taken from a saved feed URL.
 *
 * Used to prefill the reconnect form: someone who already pasted a Canvas feed
 * has told us their school, so asking again is a step they should not have to
 * repeat. Returns null for feeds that are not Canvas.
 */
export function canvasDomainFromFeedUrl(feedUrl: string | null | undefined): string | null {
  if (typeof feedUrl !== 'string') return null
  const trimmed = feedUrl.trim().replace(/^webcal:\/\//i, 'https://')
  try {
    const url = new URL(trimmed)
    if (!url.hostname.includes('.')) return null
    const isCanvas = url.hostname.toLowerCase().includes('canvas')
      || url.hostname.toLowerCase().endsWith('instructure.com')
      || url.pathname.includes('/feeds/calendars/')
    return isCanvas ? url.host : null
  } catch {
    return null
  }
}

export type CanvasFeedSummary = {
  id: string
  name?: string | null
  feed_url: string
  enabled?: boolean
  last_synced_at?: string | null
  last_error?: string | null
  consecutive_failures?: number | null
}

export function isCanvasFeed(feed: Pick<CanvasFeedSummary, 'name' | 'feed_url'>) {
  return feed.name === 'Canvas' || Boolean(canvasDomainFromFeedUrl(feed.feed_url))
}

export function feedFailed(feed: CanvasFeedSummary) {
  return Boolean(feed.last_error) || (feed.consecutive_failures ?? 0) > 0
}
