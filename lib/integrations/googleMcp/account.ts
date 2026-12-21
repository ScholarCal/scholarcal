import { ensureFreshToken, getGoogleConnection } from '@/lib/integrations/google'
import type { createAdminClient } from '@/lib/supabase/admin'

async function googleSubject(accessToken: string, fetchImpl: typeof fetch): Promise<string | null> {
  const response = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + accessToken },
  })
  if (response.status === 401 || response.status === 403) return null
  if (!response.ok) throw new Error('Google account verification is temporarily unavailable.')
  const profile = await response.json() as { sub?: unknown }
  return typeof profile.sub === 'string' && profile.sub ? profile.sub : null
}

/** Compare the Google accounts directly so a reconnect cannot move agent work to a different mailbox. */
export async function matchesConnectedGoogleAccount(
  db: ReturnType<typeof createAdminClient>,
  userId: string,
  agentToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const connection = await getGoogleConnection(db, userId)
  if (!connection) return false
  const ordinary = await ensureFreshToken(db, connection).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'GOOGLE_AUTH_EXPIRED') return null
    throw error
  })
  if (!ordinary?.accessToken) return false
  const [owner, agent] = await Promise.all([
    googleSubject(ordinary.accessToken, fetchImpl),
    googleSubject(agentToken, fetchImpl),
  ])
  return owner !== null && owner === agent
}
