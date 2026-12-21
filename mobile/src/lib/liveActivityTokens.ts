/** NTF-017: the POST /api/notifications/live-activity body for an ActivityKit token (pure, tested in node). */
export type LiveActivityTokenBody = { kind: 'push_to_start' | 'activity'; token: string; event_id?: string }

export function liveActivityTokenBody(kind: LiveActivityTokenBody['kind'], token: unknown, eventId?: unknown): LiveActivityTokenBody | null {
  if (typeof token !== 'string' || !/^[0-9a-fA-F]{16,512}$/.test(token)) return null
  if (kind === 'push_to_start') return { kind, token: token.toLowerCase() }
  if (typeof eventId !== 'string' || !eventId || eventId.length > 200) return null
  return { kind, token: token.toLowerCase(), event_id: eventId }
}
type Timer = ReturnType<typeof setTimeout>

/** Backoff for a failed token registration: 30 s, 1, 2, 4, 8 min, then every 15 min. */
export function registrationRetryDelay(attempt: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempt), 15 * 60_000)
}

/**
 * The native token stream reports each token once per app run, so the last
 * ones seen are kept here and replayed whenever a (new) account attaches its
 * registration lifecycle: signing out and into another account must not leave
 * the new account without the phone's push-to-start token.
 */
const nativeTokens = new Map<string, LiveActivityTokenBody>()
const keyOf = (body: LiveActivityTokenBody) => body.kind + ':' + body.token + ':' + (body.event_id ?? '')

export function rememberNativeToken(body: LiveActivityTokenBody) {
  // One push-to-start token per phone: a rotated token replaces the old one.
  if (body.kind === 'push_to_start') for (const [key, known] of nativeTokens) if (known.kind === 'push_to_start') nativeTokens.delete(key)
  nativeTokens.set(keyOf(body), body)
  // Only per-activity tokens are bounded; the phone's push-to-start token is never evicted.
  const activities = [...nativeTokens.entries()].filter(([, known]) => known.kind === 'activity')
  for (const [key] of activities.slice(0, Math.max(0, activities.length - 20))) nativeTokens.delete(key)
}

export function knownNativeTokens(): LiveActivityTokenBody[] {
  return [...nativeTokens.values()]
}

export function forgetNativeTokensForTest() {
  nativeTokens.clear()
}

/**
 * NTF-017 registration lifecycle for one signed-in account: each token is
 * POSTed once; a failed POST is kept and retried with bounded backoff, and
 * again whenever `retryFailed` runs (the app calls it when the phone comes
 * back online or to the foreground). `stop` (account change) cancels every
 * pending retry so nothing registers under the wrong account.
 */
export function createTokenRegistrar(post: (body: LiveActivityTokenBody) => Promise<unknown>, options: {
  onTracked?: (token: string) => void
  setTimer?: (fn: () => void, ms: number) => Timer
  clearTimer?: (timer: Timer) => void
} = {}) {
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer))
  const sent = new Set<string>()
  const failed = new Map<string, { body: LiveActivityTokenBody; attempt: number }>()
  const timers = new Map<string, Timer>()
  const inFlight = new Set<string>()
  const requests = new Set<Promise<unknown>>()
  let stopped = false

  const attemptSend = (body: LiveActivityTokenBody, attempt: number) => {
    const key = keyOf(body)
    if (stopped || inFlight.has(key)) return
    const pending = timers.get(key)
    if (pending) { clearTimer(pending); timers.delete(key) }
    sent.add(key)
    failed.delete(key)
    inFlight.add(key)
    // Tracked before the request, so sign-out releases it even if this attempt failed.
    options.onTracked?.(body.token)
    const request = post(body).then(() => { inFlight.delete(key) }, () => {
      inFlight.delete(key)
      if (stopped) return
      failed.set(key, { body, attempt })
      const timer = setTimer(() => {
        timers.delete(key)
        const entry = failed.get(key)
        if (entry) attemptSend(entry.body, entry.attempt + 1)
      }, registrationRetryDelay(attempt))
      timers.set(key, timer)
    })
    requests.add(request)
    void request.finally(() => requests.delete(request))
  }

  const registrar = {
    /** A token from the native stream (or a replay): sent unless this account already has it. */
    submit(body: LiveActivityTokenBody) {
      if (stopped || sent.has(keyOf(body))) return
      attemptSend(body, 0)
    },
    /** Online / foreground: retry every failed registration now. */
    retryFailed() {
      for (const { body, attempt } of [...failed.values()]) attemptSend(body, attempt + 1)
    },
    pending() {
      return [...failed.values()].map(({ body }) => body)
    },
    stop() {
      stopped = true
      for (const timer of timers.values()) clearTimer(timer)
      timers.clear()
      failed.clear()
      activeRegistrars.delete(registrar)
    },
    /** Resolves once every registration request already sent has finished. */
    async settled() {
      await Promise.allSettled([...requests])
    },
  }
  activeRegistrars.add(registrar)
  return registrar
}

const activeRegistrars = new Set<{ stop(): void; settled(): Promise<void> }>()

/**
 * Sign-out step 1: stop every registration lifecycle (no further POST or
 * retry) and wait for requests already in flight, so none can re-register a
 * token after the release deletes it.
 */
export async function stopTokenRegistrations(): Promise<void> {
  const registrars = [...activeRegistrars]
  for (const registrar of registrars) registrar.stop()
  await Promise.all(registrars.map((registrar) => registrar.settled()))
}
