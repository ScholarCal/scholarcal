/**
 * The clock a recording's chunk cycle runs on.
 *
 * The recorder cycles every 60 seconds: stop the MediaRecorder so it flushes a
 * complete container with headers, upload that, restart. Miss a tick and the
 * chunk simply grows — a 20-minute segment then fails the 90-second duration
 * bound in `audioDuration.ts` and is rejected before transcription. So the tick
 * has to keep arriving even when nobody is looking at the page.
 *
 * `setInterval` cannot promise that. Chrome throttles timers in hidden tabs, and
 * after five minutes applies intensive throttling that clamps them toward once
 * per minute. Pages holding an active capture stream are normally exempt, but a
 * recording that silently produces unusable segments is exactly the failure this
 * codebase has already paid for twice — it should not rest on an exemption we do
 * not control.
 *
 * Workers are not throttled. `workerClock` runs the interval inside a worker
 * that does nothing but post ticks; all the actual work stays on the main
 * thread. Where a worker cannot be constructed — SSR, a locked-down CSP, an old
 * runtime — it degrades to `intervalClock`, which is what the recorder used
 * before and is still correct while the tab is visible.
 */

export interface SessionClock {
  /** Schedule `tick` every `ms`. Returns a cancel function; calling it twice is safe. */
  every(ms: number, tick: () => void): () => void
}

/** Plain `setInterval`. Correct while the page is visible. */
export function intervalClock(): SessionClock {
  return {
    every(ms, tick) {
      const handle = setInterval(tick, ms)
      return () => clearInterval(handle)
    },
  }
}

// Deliberately tiny: the worker owns no recording state and makes no decisions,
// so a bug in it can only mean a missed or extra tick, never a lost chunk.
const TICKER_SOURCE = `
let handle = null
self.onmessage = (event) => {
  if (event.data && event.data.type === 'start') {
    if (handle !== null) clearInterval(handle)
    handle = setInterval(() => self.postMessage({ type: 'tick' }), event.data.ms)
  } else if (event.data && event.data.type === 'stop') {
    if (handle !== null) clearInterval(handle)
    handle = null
  }
}
`

/**
 * A clock that keeps ticking in a backgrounded tab.
 *
 * Falls back to `intervalClock` whenever a worker cannot be built, so callers
 * never need to handle the unsupported case themselves.
 */
export function workerClock(): SessionClock {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') {
    return intervalClock()
  }

  return {
    every(ms, tick) {
      let url: string | null = null
      let worker: Worker | null = null

      try {
        url = URL.createObjectURL(new Blob([TICKER_SOURCE], { type: 'application/javascript' }))
        worker = new Worker(url)
      } catch {
        if (url) URL.revokeObjectURL(url)
        return intervalClock().every(ms, tick)
      }

      worker.onmessage = (event: MessageEvent) => {
        if (event.data?.type === 'tick') tick()
      }
      // A worker that dies mid-recording must not silently stop the cycle.
      worker.onerror = () => {
        console.warn('[meetings] chunk-cycle worker failed; falling back to a main-thread timer')
      }
      worker.postMessage({ type: 'start', ms })

      let cancelled = false
      return () => {
        if (cancelled) return
        cancelled = true
        try {
          worker?.postMessage({ type: 'stop' })
          worker?.terminate()
        } catch { /* the worker is going away regardless */ }
        if (url) URL.revokeObjectURL(url)
      }
    },
  }
}

/**
 * A clock the caller advances by hand.
 *
 * The chunk cycle is the part of a recording that is hardest to observe and
 * easiest to get wrong, and driving it from real time makes a test either slow
 * or flaky. With this it is neither.
 */
export function manualClock(): SessionClock & { advance(ms: number): void; readonly pending: number } {
  type Scheduled = { ms: number; tick: () => void; elapsed: number }
  const scheduled = new Set<Scheduled>()

  return {
    every(ms, tick) {
      const entry: Scheduled = { ms, tick, elapsed: 0 }
      scheduled.add(entry)
      return () => { scheduled.delete(entry) }
    },
    advance(ms) {
      for (const entry of [...scheduled]) {
        entry.elapsed += ms
        while (entry.elapsed >= entry.ms) {
          entry.elapsed -= entry.ms
          // Re-check membership: a tick may cancel its own clock.
          if (!scheduled.has(entry)) break
          entry.tick()
        }
      }
    },
    get pending() {
      return scheduled.size
    },
  }
}
