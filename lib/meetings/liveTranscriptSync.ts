/**
 * Keeping a live meeting transcript current without re-reading it.
 *
 * Realtime inserts are the primary channel; polling only backstops what a
 * socket can miss (a dropped subscription, a backgrounded tab). The panel used
 * to re-download the whole transcript every 5 s regardless. This module is the
 * client half of PERF-003:
 *
 * - `TranscriptCursor` decides what `after_index` to ask for. It is the highest
 *   index up to which the transcript is *contiguous*, not the highest index held,
 *   so a segment that arrives late (chunks are transcribed concurrently) or is
 *   missed by realtime is requested again. A gap that stays open past a grace
 *   period is treated as permanent — a silent audio chunk never produces a row —
 *   otherwise one silent chunk would turn every poll back into a full re-read.
 * - `mergeTranscriptSegments` merges by `segment_index`, newest row winning, so
 *   a corrected segment replaces the old text.
 * - `LiveTranscriptPollScheduler` polls every 30 s while realtime is subscribed
 *   and every 5 s when it is not, never while the tab is hidden, never two at
 *   once, and immediately on return to the tab or a change in realtime health.
 */

export type LiveTranscriptSegment = {
  segment_index: number
  text: string
  speaker_label?: string | null
  started_at_ms?: number | null
}

export function mergeTranscriptSegments<T extends LiveTranscriptSegment>(current: readonly T[], incoming: readonly T[]): T[] {
  if (incoming.length === 0) return current as T[]
  const byIndex = new Map(current.map((segment) => [segment.segment_index, segment]))
  let changed = false
  for (const segment of incoming) {
    const existing = byIndex.get(segment.segment_index)
    if (
      existing
      && existing.text === segment.text
      && (existing.speaker_label ?? null) === (segment.speaker_label ?? null)
      && (existing.started_at_ms ?? null) === (segment.started_at_ms ?? null)
    ) continue
    byIndex.set(segment.segment_index, segment)
    changed = true
  }
  if (!changed) return current as T[]
  return [...byIndex.values()].sort((a, b) => a.segment_index - b.segment_index)
}

/** Long enough for a 60 s chunk to upload, transcribe (≤60 s) and be retried once. */
export const TRANSCRIPT_GAP_GRACE_MS = 3 * 60 * 1000

export class TranscriptCursor {
  private readonly received = new Set<number>()
  private readonly gapSeenAt = new Map<number, number>()
  private readonly gapGraceMs: number
  private readonly now: () => number
  /** Every index ≤ this is held or given up on. -1: nothing yet. */
  private contiguous = -1
  private highest = -1

  constructor(options: { gapGraceMs?: number; now?: () => number } = {}) {
    this.gapGraceMs = options.gapGraceMs ?? TRANSCRIPT_GAP_GRACE_MS
    this.now = options.now ?? Date.now
  }

  observe(indices: Iterable<number>): void {
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0) continue
      this.received.add(index)
      this.gapSeenAt.delete(index)
      if (index > this.highest) this.highest = index
    }
  }

  /** The `after_index` to request, or null for a full read. */
  afterIndex(): number | null {
    const now = this.now()
    let next = this.contiguous + 1
    while (next <= this.highest) {
      if (!this.received.has(next)) {
        const seenAt = this.gapSeenAt.get(next)
        if (seenAt === undefined) {
          this.gapSeenAt.set(next, now)
          break
        }
        if (now - seenAt <= this.gapGraceMs) break
        this.gapSeenAt.delete(next)
      }
      this.contiguous = next
      next += 1
    }
    return this.contiguous < 0 ? null : this.contiguous
  }
}

export const REALTIME_HEALTHY_POLL_MS = 30_000
export const REALTIME_DEGRADED_POLL_MS = 5_000

export type LiveTranscriptPollSchedulerOptions = {
  poll: () => Promise<void>
  isHidden: () => boolean
  realtimeHealthy?: boolean
  healthyIntervalMs?: number
  degradedIntervalMs?: number
}

export class LiveTranscriptPollScheduler {
  private readonly pollFn: () => Promise<void>
  private readonly isHidden: () => boolean
  private readonly healthyIntervalMs: number
  private readonly degradedIntervalMs: number
  private realtimeHealthy: boolean
  private timer: ReturnType<typeof setTimeout> | null = null
  private polling = false
  private running = false

  constructor(options: LiveTranscriptPollSchedulerOptions) {
    this.pollFn = options.poll
    this.isHidden = options.isHidden
    this.realtimeHealthy = options.realtimeHealthy ?? false
    this.healthyIntervalMs = options.healthyIntervalMs ?? REALTIME_HEALTHY_POLL_MS
    this.degradedIntervalMs = options.degradedIntervalMs ?? REALTIME_DEGRADED_POLL_MS
  }

  start(): void {
    this.running = true
    this.schedule()
  }

  stop(): void {
    this.running = false
    this.clearTimer()
  }

  setRealtimeHealthy(healthy: boolean): void {
    if (healthy === this.realtimeHealthy) return
    this.realtimeHealthy = healthy
    // Either the socket just dropped (catch up now) or it just (re)joined
    // (cover whatever happened before it did). Both want one read now.
    this.pollNow()
  }

  handleVisibilityChange(): void {
    if (!this.running) return
    if (this.isHidden()) {
      this.clearTimer()
      return
    }
    this.pollNow()
  }

  private pollNow(): void {
    if (!this.running) return
    this.clearTimer()
    if (this.isHidden()) return
    // A poll in flight reschedules itself on completion.
    if (this.polling) return
    void this.run()
  }

  private async run(): Promise<void> {
    this.polling = true
    try {
      await this.pollFn()
    } catch {
      // Best effort: realtime remains primary.
    } finally {
      this.polling = false
      this.schedule()
    }
  }

  private schedule(): void {
    this.clearTimer()
    if (!this.running || this.isHidden()) return
    const interval = this.realtimeHealthy ? this.healthyIntervalMs : this.degradedIntervalMs
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.running || this.isHidden() || this.polling) return
      void this.run()
    }, interval)
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
