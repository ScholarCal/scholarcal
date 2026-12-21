/**
 * Where to send the user after an OAuth round-trip.
 *
 * Only same-origin paths are accepted: a leading single slash, no protocol or
 * backslash tricks, so the parameter cannot become an open redirect.
 */
export const OAUTH_RETURN_TO_COOKIE = 'oauth_return_to'

export function sanitizeReturnTo(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null
  if (/^\/[^/]*:/.test(trimmed)) return null
  if (trimmed.length > 512) return null
  return trimmed
}

/** Append connected=<provider> to a sanitized path, keeping its own query. */
export function withConnectedFlag(path: string, provider: string): string {
  const url = new URL(path, 'http://local.invalid')
  url.searchParams.set('connected', provider)
  return `${url.pathname}${url.search}${url.hash}`
}
