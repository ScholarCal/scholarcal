const PACKAGED_CAPACITOR_ORIGINS = new Set([
  'capacitor://localhost',
  'https://localhost',
])

function configuredOrigins(): Set<string> {
  return new Set(
    (process.env.MOBILE_CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
}

/**
 * Chrome extension origins have the form `chrome-extension://<32-char-id>`.
 * We allow any such origin — the extension's service worker sends its ID as
 * the Origin header. Since the backend authenticates every request via Bearer
 * token (JWT), allowing the CORS preflight is safe: the actual auth check
 * happens in authenticateRequest, not in CORS.
 */
function isChromeExtensionOrigin(origin: string): boolean {
  return /^chrome-extension:\/\/[a-z]{32}$/.test(origin)
}

export function isAllowedMobileOrigin(origin: string | null): origin is string {
  if (!origin) return false
  return PACKAGED_CAPACITOR_ORIGINS.has(origin)
    || configuredOrigins().has(origin)
    || isChromeExtensionOrigin(origin)
}

export function mobileCorsHeaders(origin: string | null): Record<string, string> | null {
  if (!isAllowedMobileOrigin(origin)) return null

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

export function applyMobileCorsHeaders(headers: Headers, origin: string | null): boolean {
  const cors = mobileCorsHeaders(origin)
  if (!cors) return false
  for (const [name, value] of Object.entries(cors)) headers.set(name, value)
  return true
}
