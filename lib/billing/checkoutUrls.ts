type CheckoutReturnKind = 'success' | 'cancel'

const PATHS: Record<CheckoutReturnKind, string> = {
  success: '/dashboard',
  cancel: '/pricing',
}

function normalizedOrigin(value: string | undefined): string | null {
  if (!value) return null
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

/**
 * The same site reached by its other hostname.
 *
 * `scholarcal.com` and `www.scholarcal.com` both serve the app, and neither
 * redirects to the other, but only the configured origin was trusted — so
 * every visitor who arrived on the `www.` host was told "Invalid checkout
 * return URL" and could not subscribe at all.
 *
 * Accepting the sibling is not a widening of trust: it is the same
 * deployment, the same certificate, and the same registrable domain. Anything
 * beyond that one hostname pair is still refused.
 */
function wwwSiblingOrigin(origin: string): string | null {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return null
  }
  // Only real domains have a www form; localhost and bare hosts do not.
  if (!url.hostname.includes('.')) return null
  url.hostname = url.hostname.startsWith('www.')
    ? url.hostname.slice('www.'.length)
    : `www.${url.hostname}`
  // Stripping "www." must still leave a domain, never a bare label.
  return url.hostname.includes('.') ? url.origin : null
}

export function checkoutReturnOrigins({
  production,
  configuredOrigin,
  requestOrigin,
}: {
  production: boolean
  configuredOrigin?: string
  requestOrigin: string
}): string[] {
  const configured = normalizedOrigin(configuredOrigin)
  const withSibling = (origin: string | null) =>
    origin ? [origin, wwwSiblingOrigin(origin)] : []

  if (production) {
    return [...new Set(withSibling(configured).filter((origin): origin is string => Boolean(origin)))]
  }

  return [...new Set([
    normalizedOrigin(requestOrigin),
    ...withSibling(configured),
  ].filter((origin): origin is string => Boolean(origin)))]
}

/**
 * Stripe return URLs are supplied by the browser, but they must never become
 * an authenticated open redirect. Only the configured ScholarCal origin (or
 * the current local development origin) and the expected return page are
 * accepted.
 */
export function validateCheckoutReturnUrl({
  rawUrl,
  kind,
  allowedOrigins,
  additionalPathnames = [],
}: {
  rawUrl: unknown
  kind: CheckoutReturnKind
  allowedOrigins: Iterable<string>
  /** First-party return pages needed by a specific, authenticated checkout flow. */
  additionalPathnames?: Iterable<string>
}): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }

  const normalizedOrigins = new Set(
    [...allowedOrigins].flatMap((origin) => {
      try {
        return [new URL(origin).origin]
      } catch {
        return []
      }
    }),
  )

  const allowedPathnames = new Set([PATHS[kind], ...additionalPathnames])
  if (!normalizedOrigins.has(parsed.origin)) return null
  if (parsed.username || parsed.password || !allowedPathnames.has(parsed.pathname) || parsed.hash) return null
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') return null

  return parsed.toString()
}
