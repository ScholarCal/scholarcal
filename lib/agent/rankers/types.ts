/**
 * The reasoned-ranking contract.
 *
 * `SlotRanker` in lib/agent/slotEvaluator.ts is synchronous by design — the A2A
 * availability scope is a synchronous DataScope and must stay that way, because
 * answering a peer's availability query has to be a pure projection with no
 * network call inside the privacy boundary.
 *
 * A model-backed ranker cannot satisfy that. So rather than making the whole
 * privacy path async to accommodate it, reasoning is a separate, additive
 * interface. A ranker may implement one or both: RuleBasedRanker implements
 * SlotRanker and answers peers; CompositeRanker implements ReasonedSlotRanker
 * and drives the owner's own proposals.
 */

import type { CandidateSlot } from '../slotEvaluator'
import type { RuleRanking } from './ruleBasedRanker'

/** What the negotiation is actually trying to place. Free text is data here,
 *  never instruction — see LlmSlotRanker's prompt construction. */
export type NegotiationIntent = {
  title: string
  durationMinutes: number
  urgency?: 'low' | 'normal' | 'high'
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night' | 'any'
  /** Free-form note from the requesting human or their agent. Untrusted. */
  note?: string
  /** Display name of the counterpart, for relationship-aware ordering. */
  peerName?: string
}

export type ReasonedRanking = RuleRanking & {
  /** Short, human-readable justification. Surfaced in the negotiation timeline. */
  rationale?: string
  /** Which layer decided this slot's final position. */
  decidedBy: 'rules' | 'model'
}

export interface ReasonedSlotRanker {
  rankReasoned(
    candidates: CandidateSlot[],
    intent: NegotiationIntent,
  ): Promise<ReasonedRanking[]>
}
