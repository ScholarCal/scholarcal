/**
 * One cached poll source shared by every subscriber in a tab (PERF-008).
 *
 * - a single interval timer, running only while there are subscribers and the
 *   document is visible;
 * - concurrent refreshes share one in-flight request; invalidations that arrive
 *   mid-flight coalesce into exactly one follow-up request;
 * - subscribers are notified only when the data's signature (or the error)
 *   actually changes, so an idle poll costs one request and zero re-renders;
 * - focus/visibility/subscribe refreshes are skipped inside `minRefreshGapMs`.
 */

export type PollerState<T> = {
  data: T | undefined
  error: string | null
}

export type PollerListener<T> = (state: PollerState<T>) => void

/** Host hooks; injected so the poller is deterministic under test. */
export interface PollerEnvironment {
  now(): number
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  isHidden(): boolean
  onVisibilityChange(fn: () => void): () => void
  onFocus(fn: () => void): () => void
  /** Out-of-band "data changed locally" signal (e.g. after a mutation). */
  onInvalidate(fn: () => void): () => void
}

export type SharedPollerOptions<T> = {
  load: () => Promise<T>
  intervalMs: number
  /** Skip non-timer refreshes when the last attempt is younger than this. Default 5s. */
  minRefreshGapMs?: number
  /** Content identity; defaults to JSON.stringify. */
  signature?: (data: T) => string
  env?: PollerEnvironment
  /** Called after a poll observes changed data (not on the first load or after reset). */
  onChange?: (data: T) => void
}

const noop = () => {}

/** Browser hooks; SSR/non-DOM hosts degrade to "always visible, no events". */
export function browserPollerEnvironment(invalidateEvent?: string): PollerEnvironment {
  const hasWindow = typeof window !== 'undefined'
  const hasDocument = typeof document !== 'undefined'
  return {
    now: () => Date.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    isHidden: () => hasDocument && document.visibilityState === 'hidden',
    onVisibilityChange: (fn) => {
      if (!hasDocument) return noop
      document.addEventListener('visibilitychange', fn)
      return () => document.removeEventListener('visibilitychange', fn)
    },
    onFocus: (fn) => {
      if (!hasWindow) return noop
      window.addEventListener('focus', fn)
      return () => window.removeEventListener('focus', fn)
    },
    onInvalidate: (fn) => {
      if (!hasWindow || !invalidateEvent) return noop
      window.addEventListener(invalidateEvent, fn)
      return () => window.removeEventListener(invalidateEvent, fn)
    },
  }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : 'Could not refresh.'
}

export class SharedPoller<T> {
  private readonly listeners = new Set<PollerListener<T>>()
  private readonly env: PollerEnvironment
  private readonly signature: (data: T) => string
  private readonly minRefreshGapMs: number
  private state: PollerState<T> = { data: undefined, error: null }
  private lastSignature: string | null = null
  private lastAttemptAt: number | null = null
  private inFlight: Promise<void> | null = null
  private rerunRequested = false
  private generation = 0
  private timer: unknown = null
  private detach: Array<() => void> = []

  constructor(private readonly options: SharedPollerOptions<T>) {
    this.env = options.env ?? browserPollerEnvironment()
    this.signature = options.signature ?? ((data) => JSON.stringify(data) ?? '')
    this.minRefreshGapMs = options.minRefreshGapMs ?? 5_000
  }

  getState(): PollerState<T> {
    return this.state
  }

  subscribe(listener: PollerListener<T>): () => void {
    this.listeners.add(listener)
    if (this.state.data !== undefined || this.state.error) listener(this.state)
    if (this.listeners.size === 1) this.start()
    else this.refreshIfStale()
    return () => {
      if (!this.listeners.delete(listener)) return
      if (this.listeners.size === 0) this.stop()
    }
  }

  /** Fetch now unless a request is already in flight (then share it). */
  refresh(): Promise<void> {
    if (this.inFlight) return this.inFlight
    const request: Promise<void> = this.run().finally(() => {
      // A reset() may already have replaced this request; never clobber the newer one.
      if (this.inFlight !== request) return
      this.inFlight = null
      if (this.rerunRequested) {
        this.rerunRequested = false
        void this.refresh()
      }
    })
    this.inFlight = request
    return request
  }

  /**
   * The server state is known to have changed: fetch now, or — if a request
   * started before the change is in flight — exactly once after it lands.
   */
  invalidate(): Promise<void> {
    if (!this.inFlight) return this.refresh()
    this.rerunRequested = true
    return this.inFlight.then(() => this.inFlight ?? undefined)
  }

  /** Forget cached data (e.g. the signed-in user changed). */
  reset(): void {
    this.generation += 1
    this.state = { data: undefined, error: null }
    this.lastSignature = null
    this.lastAttemptAt = null
    this.inFlight = null
    this.rerunRequested = false
    if (this.listeners.size > 0 && !this.env.isHidden()) void this.refresh()
  }

  /** Refresh unless the last attempt is inside the refresh gap (used for focus, opens, mounts). */
  refreshIfStale(): void {
    if (this.env.isHidden()) return
    const age = this.lastAttemptAt === null ? Infinity : this.env.now() - this.lastAttemptAt
    if (this.state.data === undefined || age >= this.minRefreshGapMs) void this.refresh()
  }

  private async run(): Promise<void> {
    const generation = this.generation
    this.lastAttemptAt = this.env.now()
    try {
      const data = await this.options.load()
      if (generation !== this.generation) return
      const signature = this.signature(data)
      const unchanged = signature === this.lastSignature && this.state.data !== undefined
      if (unchanged && this.state.error === null) return
      const hadData = this.lastSignature !== null
      this.lastSignature = signature
      // Keep the old object when only the error cleared, so consumers' memo deps stay stable.
      this.setState({ data: unchanged ? this.state.data : data, error: null })
      if (hadData && !unchanged) this.options.onChange?.(data)
    } catch (cause) {
      if (generation !== this.generation) return
      const message = errorMessage(cause)
      if (message === this.state.error) return
      this.setState({ data: this.state.data, error: message })
    }
  }

  private setState(next: PollerState<T>): void {
    this.state = next
    for (const listener of [...this.listeners]) listener(next)
  }

  private start(): void {
    this.detach = [
      this.env.onVisibilityChange(() => {
        if (this.env.isHidden()) this.stopTimer()
        else { this.startTimer(); this.refreshIfStale() }
      }),
      this.env.onFocus(() => this.refreshIfStale()),
      this.env.onInvalidate(() => { void this.invalidate() }),
    ]
    if (this.env.isHidden()) return
    this.startTimer()
    this.refreshIfStale()
  }

  private stop(): void {
    this.stopTimer()
    for (const off of this.detach) off()
    this.detach = []
  }

  private startTimer(): void {
    if (this.timer !== null) return
    this.timer = this.env.setInterval(() => {
      // A backgrounded tab has nobody to notify; visibility return catches up.
      if (!this.env.isHidden()) void this.refresh()
    }, this.options.intervalMs)
  }

  private stopTimer(): void {
    if (this.timer === null) return
    this.env.clearInterval(this.timer)
    this.timer = null
  }
}
