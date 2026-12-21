/**
 * The public iCal URL other calendar apps subscribe to.
 *
 * Built in one place because two screens show it (Settings and the intro), and
 * a mismatch would hand someone a link that silently stops matching the one in
 * Settings.
 */
export function buildCalendarFeedUrl(
  feedToken: string | null | undefined,
  origin: string | null | undefined,
): string | null {
  if (!feedToken || !origin) return null
  return `${origin.replace(/\/$/, '')}/api/calendar/ical?token=${encodeURIComponent(feedToken)}`
}

/** The canonical app origin, falling back to wherever this page is served. */
export function resolveAppOrigin(): string | null {
  const canonical = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (canonical) return canonical
  return typeof window !== 'undefined' ? window.location.origin : null
}
