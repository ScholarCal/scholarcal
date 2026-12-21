/**
 * CompositeRanker — rules first, model second, rules again if the model fails.
 *
 * This is the class that makes the model safe to depend on. Negotiation runs
 * unattended, often while the owner is asleep, so "the ranking model was slow"
 * must degrade to a worse ordering and never to a missed meeting or an illegal
 * proposal. Every failure mode — timeout, non-JSON output, a hallucinated
 * index, a missing API key — lands in the same place: the rule layer's
 * ordering, which was computed before the model was ever called.
 *
 * The rule layer is therefore not a fallback bolted on for errors. It is the
 * answer, and the model is an improvement applied to it when available.
 */

import type { CandidateSlot } from '../slotEvaluator'
import type { RuleBasedRanker } from './ruleBasedRanker'
import type { NegotiationIntent, ReasonedRanking, ReasonedSlotRanker } from './types'

export type RankerDegradation = {
  degraded: boolean
  reason?: string
}

export type CompositeRankerOptions = {
  /** Called when the model layer fails, for audit and telemetry. */
  onDegraded?: (reason: string) => void
}

export class CompositeRanker implements ReasonedSlotRanker {
  private lastDegradation: RankerDegradation = { degraded: false }

  constructor(
    private readonly rules: RuleBasedRanker,
    private readonly reasoner: ReasonedSlotRanker | null,
    private readonly options: CompositeRankerOptions = {},
  ) {}

  /** Whether the most recent ranking fell back, and why. */
  degradation(): RankerDegradation {
    return { ...this.lastDegradation }
  }

  private ruleOnly(candidates: CandidateSlot[]): ReasonedRanking[] {
    return this.rules
      .rankWithReasons(candidates)
      .map((ranking) => ({ ...ranking, decidedBy: 'rules' as const }))
  }

  async rankReasoned(
    candidates: CandidateSlot[],
    intent: NegotiationIntent,
  ): Promise<ReasonedRanking[]> {
    if (!this.reasoner) {
      this.lastDegradation = { degraded: false }
      return this.ruleOnly(candidates)
    }

    try {
      const ranked = await this.reasoner.rankReasoned(candidates, intent)

      // Defence in depth. The reasoner validates its own model output, but this
      // class is what the rest of the system trusts, so it re-checks the one
      // property that matters: the model may not have invented a slot.
      const allowed = new Set(candidates.map((slot) => `${slot.start}/${slot.end}`))
      const smuggled = ranked.find((ranking) => !allowed.has(`${ranking.slot.start}/${ranking.slot.end}`))
      if (smuggled) throw new Error('ranker returned a slot that was not a candidate')
      if (ranked.length !== candidates.length) {
        throw new Error('ranker returned a different number of slots than it was given')
      }

      this.lastDegradation = { degraded: false }
      return ranked
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      this.lastDegradation = { degraded: true, reason }
      this.options.onDegraded?.(reason)
      return this.ruleOnly(candidates)
    }
  }

  /** The best legal slot, or null when every candidate breaks a hard rule. */
  async bestReasonedSlot(
    candidates: CandidateSlot[],
    intent: NegotiationIntent,
  ): Promise<ReasonedRanking | null> {
    const ranked = await this.rankReasoned(candidates, intent)
    return ranked.find((ranking) => ranking.legal) ?? null
  }
}
