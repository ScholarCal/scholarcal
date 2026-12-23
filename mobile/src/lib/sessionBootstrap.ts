/**
 * IOS-017: keep a signed-in phone signed in across app restarts.
 *
 * After the app has been closed for more than an hour the stored access token
 * has expired, so the first getSession() at launch has to refresh it over the
 * network. On iOS that first request often fails for reasons that have nothing
 * to do with the account (no connection yet, a WKWebView "Load failed" right
 * after launch). supabase-js keeps the session in storage on such a failure but
 * answers getSession() with `session: null`, and the app used to take that as
 * "signed out": it showed the sign-in screen, the owner signed in again, and
 * the old, perfectly valid session was abandoned.
 *
 * Kept free of Capacitor and React imports so the rules can be tested in node.
 */
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'

/**
 * A refresh failure that says nothing about the session itself: the request
 * never got a real answer (offline, timeout, 5xx). The refresh token may well
 * still be good, so nothing may be thrown away on this kind of error.
 */
export function isTransientAuthError(error: unknown): boolean {
  if (!error) return false
  if (isAuthRetryableFetchError(error)) return true
  const record = error as { name?: unknown; status?: unknown }
  if (record.name === 'AuthRetryableFetchError') return true
  // Another refresh already replaced the stored session; this answer is stale.
  if (record.name === 'AuthRefreshDiscardedError') return true
  // A plain fetch failure that escaped supabase-js (TypeError: Load failed).
  if (error instanceof TypeError) return true
  const status = typeof record.status === 'number' ? record.status : null
  // 429: too many refreshes from this network (shared campus Wi-Fi), not a dead session.
  return status === 0 || status === 429 || (status !== null && status >= 500)
}

/**
 * IOS-026: supabase-js deletes the stored session on any refresh answer below
 * 500, including 429 (rate limited, counted per network address). Present a
 * rate-limited refresh as 503 so it keeps the session and tries again.
 */
export function keepSessionWhenRateLimited(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await send(input, init)
    if (response.status !== 429) return response
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.includes('/auth/v1/token') || !url.includes('grant_type=refresh_token')) return response
    return new Response(response.body, { status: 503, statusText: 'Rate limited', headers: response.headers })
  }
}

export type RefreshOutcome = 'refreshed' | 'transient' | 'dead'

/** What a refreshSession() result means for the session on this phone. */
export function classifyRefresh(result: { session?: Session | null; error?: unknown }): RefreshOutcome {
  if (result.session?.access_token) return 'refreshed'
  return isTransientAuthError(result.error) ? 'transient' : 'dead'
}

export type BootstrapState = { session: Session | null; loading: boolean; reconnecting: boolean }

export type SessionBootstrapDeps = {
  getSession: () => Promise<{ data: { session: Session | null }; error?: unknown }>
  onAuthStateChange: (callback: (event: AuthChangeEvent, session: Session | null) => void) => { unsubscribe: () => void }
  publish: (state: BootstrapState) => void
  /** Wait before the next attempt; resolves early when the phone comes back online. */
  wait: (ms: number) => Promise<void>
}

/** Backoff between launch attempts while the network is not answering. */
export const BOOTSTRAP_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]

/**
 * Decides what the app shows at launch.
 *
 * - A stored session that cannot be refreshed right now because of the
 *   network keeps the app on its loading screen (marked `reconnecting`) and is
 *   retried; it never shows the sign-in screen.
 * - INITIAL_SESSION with no session is ignored: it fires for exactly that
 *   transient failure, and the launch check above is the one that decides.
 * - Once a real auth event has arrived (SIGNED_IN, TOKEN_REFRESHED,
 *   SIGNED_OUT, ...), a launch check that finishes later cannot overwrite it.
 */
export function startSessionBootstrap(deps: SessionBootstrapDeps): () => void {
  let stopped = false
  let decided = false
  const publish = (state: BootstrapState) => { if (!stopped) deps.publish(state) }

  const subscription = deps.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION' && !session) return
    decided = true
    publish({ session, loading: false, reconnecting: false })
  })

  void (async () => {
    for (let attempt = 0; !stopped && !decided; attempt++) {
      let session: Session | null = null
      let error: unknown = null
      try {
        const result = await deps.getSession()
        session = result.data.session
        error = result.error ?? null
      } catch (cause) {
        error = cause
      }
      if (stopped || decided) return
      if (session || !isTransientAuthError(error)) {
        decided = true
        publish({ session, loading: false, reconnecting: false })
        return
      }
      publish({ session: null, loading: true, reconnecting: true })
      await deps.wait(BOOTSTRAP_RETRY_DELAYS_MS[Math.min(attempt, BOOTSTRAP_RETRY_DELAYS_MS.length - 1)])
    }
  })()

  return () => {
    stopped = true
    subscription.unsubscribe()
  }
}
