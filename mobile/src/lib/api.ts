import { supabase } from './auth'
import { classifyRefresh } from './sessionBootstrap'
import { aiRequestRefusal } from './aiPermission'

export const API_ORIGIN = (import.meta.env.VITE_API_URL || 'https://scholarcal.com').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(message: string, public status: number, public payload?: unknown) {
    super(message)
  }
}

/**
 * A request has no business hanging forever.
 *
 * Without a deadline, a captive portal or a stalled connection leaves screens
 * on a spinner with no way forward — Contacts renders a full-screen "Loading
 * contacts…" with no retry, so the app looks hung. Generous enough for a slow
 * network, short enough that the user learns something went wrong.
 */
const REQUEST_TIMEOUT_MS = 30_000
/**
 * Uploads get far longer. A minute of meeting audio on a weak connection
 * legitimately takes minutes, and killing it would discard captured audio —
 * the opposite of what a deadline is for.
 */
const UPLOAD_TIMEOUT_MS = 180_000

/**
 * Signs the user out after the refresh token is genuinely dead.
 *
 * Ordinary expiry never reaches here — supabase-js refreshes on demand. A dead
 * refresh token (revoked, password changed, long inactivity) used to leave the
 * app looking signed in, every screen showing a banner with no sign-in button,
 * and the only escape buried in More → Settings → Sign out. Signing out lets
 * `App` fall back to the sign-in screen, which is the thing the user needs.
 *
 * A refresh that failed only because the network did not answer is NOT a dead
 * session: the phone keeps its sign-in and the request fails as a connection
 * error. Signing out then is what logged people out after reopening the app.
 * And the sign-out is local: this phone's session is the one that died, so
 * other devices keep theirs.
 */
async function recoverFromExpiredSession(): Promise<string | null> {
  const result = await supabase.auth.refreshSession()
    .then(({ data, error }) => ({ session: data?.session ?? null, error }))
    .catch((error: unknown) => ({ session: null, error }))
  const outcome = classifyRefresh(result)
  if (outcome === 'refreshed') return result.session!.access_token
  if (outcome === 'transient') throw new ApiError('Could not reach ScholarCal. Check your connection.', 0)
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  return null
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const refusal = aiRequestRefusal(path, init.method)
  if (refusal) throw new ApiError(refusal.message, 403, { error: refusal.message, code: refusal.code })

  const { data: { session } } = await supabase.auth.getSession()
  let token = session?.access_token ?? null
  if (!token) {
    token = await recoverFromExpiredSession()
    if (!token) throw new ApiError('Your session expired. Please sign in again.', 401)
  }

  const send = async (bearer: string) => {
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${bearer}`)
    headers.set('Accept', 'application/json')
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    // An explicit signal from the caller wins; otherwise impose a deadline.
    return fetch(`${API_ORIGIN}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(
        init.body instanceof FormData ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
      ),
    })
  }

  let response: Response
  try {
    response = await send(token)
  } catch (cause) {
    const timedOut = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')
    if (timedOut) throw new ApiError('That took too long. Check your connection and try again.', 408)
    throw new ApiError('Could not reach ScholarCal. Check your connection.', 0)
  }

  // The token was accepted locally but rejected upstream: refresh once and
  // retry before concluding the session is gone.
  if (response.status === 401) {
    const refreshed = await recoverFromExpiredSession()
    if (!refreshed) throw new ApiError('Your session expired. Please sign in again.', 401)
    response = await send(refreshed).catch(() => response)
  }

  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : null
    const message = typeof record?.error === 'string' ? record.error : `Request failed (${response.status})`
    throw new ApiError(message, response.status, body)
  }
  return body as T
}

export function postJson<T>(path: string, body: unknown) {
  return apiJson<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

export function patchJson<T>(path: string, body: unknown) {
  return apiJson<T>(path, { method: 'PATCH', body: JSON.stringify(body) })
}

export function deleteJson<T>(path: string) {
  return apiJson<T>(path, { method: 'DELETE' })
}

/** Multipart POST — fetch supplies the boundary, so no Content-Type is set here. */
export function postForm<T>(path: string, body: FormData) {
  return apiJson<T>(path, { method: 'POST', body })
}
