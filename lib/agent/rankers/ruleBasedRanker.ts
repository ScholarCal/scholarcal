/**
 * RuleBasedRanker — the deterministic floor under every negotiation.
 *
 * Subclasses SlotEvaluator rather than replacing it: the base class already
 * owns the privacy invariant (ingest events, retain only opaque busy windows)
 * and its regression tests still govern that behaviour. What this adds is the
 * rest of the owner's constraints, which SlotEvaluator has no way to know
 * about because it holds no preferences — working hours, buffer, and daily
 * load, sourced from an AvailabilityProfile.
 *
 * The important product is not the score, it is `legalSlots()`. Everything
 * downstream — including the model — chooses from that set and cannot add to
 * it. A slot that violates a hard constraint is not ranked low, it is absent,
 * so an unavailable time is not merely discouraged but inexpressible.
 *
 * Hard vs. soft is a deliberate split:
 *  - conflict, working hours, and buffer are HARD. Each one, violated, produces
 *    a proposal the owner would have to decline by hand, which is the failure
 *    this layer exists to prevent.
 *  - daily cap is SOFT. The preference is worded "about N hours"; a genuinely
 *    busy day should still surface times rather than go silent.
 */

import type { AvailabilityProfile } from '../availabilityProfile'
import {
  SlotEvaluator,
  type CandidateSlot,
  type ScoreSlotStrategy,
  type SlotRanking,
} from '../slotEvaluator'

export type RuleViolation =
  | 'conflict'
  | 'outside_working_hours'
  | 'buffer'
  | 'daily_cap'

const HARD_VIOLATIONS: ReadonlySet<RuleViolation> = new Set<RuleViolation>([
  'conflict',
  'outside_working_hours',
  'buffer',
])

export type RuleRanking = SlotRanking & {
  violations: RuleViolation[]
  /** False when any hard constraint is violated. */
  legal: boolean
}

export function isHardViolation(violation: RuleViolation): boolean {
  return HARD_VIOLATIONS.has(violation)
}

/** Penalty applied per soft violation. Keeps a capped day rankable but last. */
const SOFT_VIOLATION_PENALTY = 0.5

export class RuleBasedRanker extends SlotEvaluator {
  constructor(
    private readonly profile: AvailabilityProfile,
    options: { scoreSlot?: ScoreSlotStrategy } = {},
  ) {
    // The profile's windows are already redacted, so the base class receives
    // them in its raw-event shape and applies its default (identity-ish)
    // redaction. No raw event ever reaches either class.
    super(
      profile.busyWindows().map((window) => ({
        start_time: window.start,
        end_time: window.end,
      })),
      {
        maxDailyHours: profile.preferences.maxDailyScheduledHours,
        ...(options.scoreSlot ? { scoreSlot: options.scoreSlot } : {}),
      },
    )
  }

  /** Every constraint this slot breaks, hard and soft. */
  violationsFor(slot: CandidateSlot): RuleViolation[] {
    const violations: RuleViolation[] = []
    if (this.profile.hasConflict(slot)) violations.push('conflict')
    if (!this.profile.isWithinWorkingHours(slot)) violations.push('outside_working_hours')
    // A slot that already conflicts trivially violates the buffer too;
    // reporting both would double-penalize and read as two separate problems.
    if (!violations.includes('conflict') && this.profile.violatesBuffer(slot)) {
      violations.push('buffer')
    }
    if (this.profile.exceedsDailyCap(slot)) violations.push('daily_cap')
    return violations
  }

  /**
   * Full ranking with the reason each slot scored as it did. This is what the
   * model and the audit trail consume; `rank()` below stays the narrow,
   * interface-compatible projection.
   */
  rankWithReasons(candidates: CandidateSlot[]): RuleRanking[] {
    const key = (slot: CandidateSlot) => `${slot.start}/${slot.end}`
    const base = new Map(super.rank(candidates).map((ranking) => [key(ranking.slot), ranking]))

    return candidates
      .map((slot) => {
        const violations = this.violationsFor(slot)
        const hard = violations.filter(isHardViolation)
        const soft = violations.filter((violation) => !isHardViolation(violation))
        const baseScore = base.get(key(slot))?.score ?? 0
        const score = hard.length > 0
          ? 0
          : Number((baseScore * Math.pow(SOFT_VIOLATION_PENALTY, soft.length)).toFixed(4))

        return {
          slot,
          score,
          hasConflict: violations.includes('conflict'),
          violations,
          legal: hard.length === 0,
        }
      })
      .sort((left, right) => right.score - left.score)
  }

  /**
   * The candidates a proposal may legally use. Order is the rule layer's own
   * preference; the model may reorder this list but may never extend it.
   */
  legalSlots(candidates: CandidateSlot[]): CandidateSlot[] {
    return this.rankWithReasons(candidates)
      .filter((ranking) => ranking.legal)
      .map((ranking) => ranking.slot)
  }

  /**
   * SlotRanker contract. Preference violations collapse into the same score
   * space the base class uses, so existing callers — including the A2A
   * availability scope — get preference-aware results without knowing this
   * subclass exists.
   */
  override rank(candidates: CandidateSlot[]): SlotRanking[] {
    return this.rankWithReasons(candidates).map(({ slot, score, hasConflict }) => ({
      slot,
      score,
      hasConflict,
    }))
  }
}
