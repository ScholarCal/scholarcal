import type { SlotRanker, CandidateSlot } from '@/lib/agent/slotEvaluator'
import type { DataScope } from '@/lib/privacy/dataScope'

export type AvailabilityView = {
  availableTimes: Array<{ start: string; end: string; score: number }>
  unavailableCandidateCount: number
}

/**
 * What an A2A peer is allowed to learn from a share_availability request:
 * scored candidate times and a count, never the underlying calendar. Backed
 * by any SlotRanker (local SlotEvaluator today; a remote evaluator later).
 */
export class AvailabilityDataScope implements DataScope<CandidateSlot[], AvailabilityView> {
  constructor(private readonly ranker: SlotRanker) {}

  query(candidates: CandidateSlot[]): AvailabilityView {
    const ranked = this.ranker.rank(candidates)
    const availableTimes = ranked
      .filter((candidate) => !candidate.hasConflict)
      .map((candidate) => ({ ...candidate.slot, score: candidate.score }))
    return {
      availableTimes,
      unavailableCandidateCount: ranked.length - availableTimes.length,
    }
  }
}
