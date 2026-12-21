import { asRedactionPolicy, type RedactionPolicy } from '@/lib/privacy/dataScope'

/**
 * Privacy-preserving slot evaluation for agent-to-agent negotiation.
 *
 * The core privacy invariant of ScholarCal's A2A negotiation: an agent must
 * never reveal its owner's raw calendar (titles, attendees, locations) to a
 * counterpart. It exposes only *rankings over candidate times*.
 *
 * OOP realization of that invariant:
 *  - Encapsulation: SlotEvaluator ingests full events but keeps ONLY opaque
 *    busy windows ({start,end}) internally; getBusyWindows never leaks details.
 *  - Abstraction: the SlotRanker interface is all a negotiator needs — it can
 *    be backed by local events today or a remote agent's evaluator later.
 *  - Polymorphism: pass a different scoreSlot strategy (e.g. prefer mornings,
 *    minimize same-day load) without changing the negotiation flow, or a
 *    different `redaction` RedactionPolicy (lib/privacy/dataScope.ts) for how
 *    raw events are reduced to busy windows.
 */

export type BusyWindow = { start: string; end: string }

export type CandidateSlot = { start: string; end: string }

export type SlotRanking = {
  slot: CandidateSlot
  /** 0..1 — higher is a better time for this agent's owner. */
  score: number
  hasConflict: boolean
}

export interface SlotRanker {
  /** The only thing an agent shares outward: scores over candidate times. */
  rank(candidates: CandidateSlot[]): SlotRanking[]
}

/** Strategy signature: score a single candidate given the same-day context. */
export type ScoreSlotStrategy = (input: {
  slot: CandidateSlot
  hasConflict: boolean
  sameDayBusyMinutes: number
  maxDailyMinutes: number
}) => number

type RawEvent = { start_time: string | null; end_time: string | null }

/** Strip events to opaque busy windows — the privacy boundary in one function. */
export function toBusyWindows(
  events: Array<RawEvent>,
): BusyWindow[] {
  const windows: BusyWindow[] = []
  for (const event of events) {
    if (!event.start_time || !event.end_time) continue
    const start = new Date(event.start_time)
    const end = new Date(event.end_time)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue
    windows.push({ start: start.toISOString(), end: end.toISOString() })
  }
  return windows
}

function overlaps(a: CandidateSlot, b: BusyWindow): boolean {
  return (
    new Date(a.start).getTime() < new Date(b.end).getTime() &&
    new Date(a.end).getTime() > new Date(b.start).getTime()
  )
}

function utcDay(iso: string): string {
  return iso.slice(0, 10)
}

/** Default strategy: no conflict is required; fewer same-day meetings scores higher. */
export const defaultScoreSlot: ScoreSlotStrategy = ({
  hasConflict,
  sameDayBusyMinutes,
  maxDailyMinutes,
}) => {
  if (hasConflict) return 0
  const loadRatio = maxDailyMinutes > 0 ? Math.min(1, sameDayBusyMinutes / maxDailyMinutes) : 0
  // Lighter days score higher; base 0.6 so any conflict-free slot is viable.
  return Number((0.6 + 0.4 * (1 - loadRatio)).toFixed(4))
}

/** Default redaction: strip events to opaque busy windows, as a RedactionPolicy. */
export const busyWindowRedaction: RedactionPolicy<RawEvent[], BusyWindow[]> = asRedactionPolicy(toBusyWindows)

/**
 * Encapsulates one owner's availability. Constructed from full events, it
 * retains only busy windows and exposes ranking — never the events.
 */
export class SlotEvaluator implements SlotRanker {
  private readonly busy: BusyWindow[]
  private readonly maxDailyMinutes: number
  private readonly scoreSlot: ScoreSlotStrategy

  constructor(
    events: Array<RawEvent>,
    options: {
      maxDailyHours?: number
      scoreSlot?: ScoreSlotStrategy
      /** Swap how raw events are reduced to busy windows — e.g. a remote
       *  agent's own redaction rules — without touching negotiation flow. */
      redaction?: RedactionPolicy<RawEvent[], BusyWindow[]>
    } = {},
  ) {
    this.busy = (options.redaction ?? busyWindowRedaction).redact(events)
    this.maxDailyMinutes = (options.maxDailyHours ?? 6) * 60
    this.scoreSlot = options.scoreSlot ?? defaultScoreSlot
  }

  /** Exposed for auditing/tests — returns opaque windows, no event details. */
  getBusyWindows(): BusyWindow[] {
    return this.busy.map((w) => ({ ...w }))
  }

  private sameDayBusyMinutes(day: string): number {
    return this.busy
      .filter((w) => utcDay(w.start) === day)
      .reduce((sum, w) => sum + (new Date(w.end).getTime() - new Date(w.start).getTime()) / 60000, 0)
  }

  rank(candidates: CandidateSlot[]): SlotRanking[] {
    return candidates
      .map((slot) => {
        const hasConflict = this.busy.some((w) => overlaps(slot, w))
        const score = this.scoreSlot({
          slot,
          hasConflict,
          sameDayBusyMinutes: this.sameDayBusyMinutes(utcDay(slot.start)),
          maxDailyMinutes: this.maxDailyMinutes,
        })
        return { slot, score, hasConflict }
      })
      .sort((a, b) => b.score - a.score)
  }

  /** Convenience: the highest-scoring conflict-free slot, or null. */
  bestSlot(candidates: CandidateSlot[]): SlotRanking | null {
    const ranked = this.rank(candidates).filter((r) => !r.hasConflict && r.score > 0)
    return ranked[0] ?? null
  }
}
