/**
 * Reading an auth user by id, from wherever the caller happens to be.
 *
 * Three places needed this and all three got it wrong in a different way:
 *
 *  - `lib/agent/negotiator.ts` did `.from('auth.users' as string)`. PostgREST
 *    does not expose the `auth` schema, so it always failed — and because
 *    `.from()` returns `{ data: null, error }` rather than throwing, the
 *    surrounding try/catch never fired and the failure looked like "no such
 *    user". Every known contact was scored as a stranger.
 *  - `app/api/unified/events/route.ts` and `lib/mail/signature.ts` went to a
 *    `profiles` table that no migration creates.
 *
 * The one thing that does work is the admin API, which reads `auth.users`
 * directly. Callers run in different contexts — request handlers with a session,
 * background workers with a service-role client, dispatchers with neither — so
 * this tries them in order and returns null rather than throwing, because every
 * caller here wants to degrade rather than fail.
 */

export type AuthUserLike = {
  id?: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
  identities?: Array<{ identity_data?: Record<string, unknown> | null; provider?: string | null }> | null
}

type MaybeAuthClient = {
  auth?: {
    admin?: { getUserById?: (id: string) => Promise<{ data?: { user?: unknown } | null }> }
    getUser?: () => Promise<{ data?: { user?: unknown } | null }>
  }
} | null | undefined

/** Only accept a record that is actually the user we asked for. */
function matching(user: unknown, expectedUserId: string): AuthUserLike | null {
  if (!user || typeof user !== 'object') return null
  const candidate = user as AuthUserLike
  if (candidate.id && candidate.id !== expectedUserId) return null
  return candidate
}

/** The auth user, or null if no available path can read it. */
export async function fetchAuthUser(
  supabase: unknown,
  userId: string,
): Promise<AuthUserLike | null> {
  if (!userId) return null
  const client = supabase as MaybeAuthClient

  try {
    const admin = client?.auth?.admin
    if (typeof admin?.getUserById === 'function') {
      const { data } = await admin.getUserById(userId)
      const user = matching(data?.user, userId)
      if (user) return user
    }
  } catch { /* fall through */ }

  try {
    if (typeof client?.auth?.getUser === 'function') {
      const { data } = await client.auth.getUser()
      const user = matching(data?.user, userId)
      if (user) return user
    }
  } catch { /* fall through */ }

  try {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { data } = await createAdminClient().auth.admin.getUserById(userId)
    return matching(data?.user, userId)
  } catch {
    return null
  }
}

/**
 * Several auth users at once, for the places that render a roster.
 *
 * The admin API has no batch read, so this is N lookups — bounded by the number
 * of distinct people sharing a calendar, which is small. Missing users are
 * simply absent from the map; callers already have a fallback for that.
 */
export async function fetchAuthUsers(
  supabase: unknown,
  userIds: readonly string[],
): Promise<Map<string, AuthUserLike>> {
  const unique = [...new Set(userIds.filter(Boolean))]
  const found = new Map<string, AuthUserLike>()
  if (unique.length === 0) return found

  const results = await Promise.all(
    unique.map(async (id) => [id, await fetchAuthUser(supabase, id)] as const),
  )
  for (const [id, user] of results) {
    if (user) found.set(id, user)
  }
  return found
}

/** The user's email, when it can be read. */
export async function fetchAuthUserEmail(
  supabase: unknown,
  userId: string,
): Promise<string | null> {
  const user = await fetchAuthUser(supabase, userId)
  const email = user?.email
  return typeof email === 'string' && email.trim() ? email.trim() : null
}
