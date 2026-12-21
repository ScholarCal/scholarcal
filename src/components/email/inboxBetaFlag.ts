/**
 * Client-side read of the inbox limited-beta flag (SEC-009).
 *
 * `/api/integrations/status` returns `capabilities.inboxBeta`. Anything other
 * than an explicit `true` (missing field, failed request, old server) hides the
 * inbox entry points, because the server rejects inbox calls for users who are
 * not on the allowlist anyway.
 */
export function readInboxBetaFlag(statusBody: unknown): boolean {
  if (!statusBody || typeof statusBody !== 'object') return false
  const capabilities = (statusBody as { capabilities?: unknown }).capabilities
  if (!capabilities || typeof capabilities !== 'object') return false
  return (capabilities as { inboxBeta?: unknown }).inboxBeta === true
}

export async function fetchInboxBetaFlag(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl('/api/integrations/status', { credentials: 'include' })
    if (!res.ok) return false
    return readInboxBetaFlag(await res.json())
  } catch {
    return false
  }
}
