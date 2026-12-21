/**
 * NegotiationPolicy — what the agent does once the times are ranked.
 *
 * Ranking answers "which slot", which is the easy half. The half that decides
 * whether an autonomous agent is pleasant or alarming is "and may I just book
 * it?" That question has a small number of correct answers, and they follow
 * from the pair's trust level and the shape of the request — not from anything
 * a model should be re-deriving on every message.
 *
 * So it is encoded here as rules. This is the "take the guesswork out" half of
 * the design: by the time the model is involved, it is choosing between times,
 * never deciding how much authority it has. Authority is decided by the trust
 * level already stored on the message, plus a small number of caps.
 *
 * Trust levels mirror `AgentMessage['trustLevel']` in lib/agent/messenger.ts so
 * a policy can be selected straight from a received message.
 */

import type { AvailabilityProfile } from './availabilityProfile'
import type { CandidateSlot } from './slotEvaluator'
import type { ReasonedRanking } from './rankers/types'
import type { NegotiationIntent } from './rankers/types'

export type NegotiationTrustLevel = 'auto' | 'confirm' | 'deny' | 'irreversible'

export type NegotiationDecisionAction = 'accept' | 'counter' | 'ask_owner' | 'decline'

export type NegotiationDecision = {
  action: NegotiationDecisionAction
  /** The slot being accepted, or the lead alternative when countering. */
  slot?: CandidateSlot
  /** Alternatives offered with a counter, best first. */
  alternatives?: CandidateSlot[]
  /** Plain-language reason, safe to show the owner and to audit. */
  rationale: string
  policy: string
}

export type PolicyInput = {
  ranked: ReasonedRanking[]
  intent: NegotiationIntent
  profile: AvailabilityProfile
  /** True when the model layer failed and ordering is rule-only. */
  degraded?: boolean
}

/**
 * Long meetings are not auto-booked even under full trust. The threshold is
 * about consequence, not conflict: a two-hour hole in a day is something a
 * person wants to have agreed to, and an agent that books four hours while its
 * owner sleeps is the behaviour that makes people turn agents off.
 */
export const DEFAULT_AUTO_ACCEPT_MAX_MINUTES = 120

/** How many alternatives a counter-proposal carries. */
export const DEFAULT_COUNTER_ALTERNATIVES = 3

export abstract class NegotiationPolicy {
  abstract readonly name: string
  abstract decide(input: PolicyInput): NegotiationDecision

  /** Legal candidates in decided order. */
  protected legal(input: PolicyInput): ReasonedRanking[] {
    return input.ranked.filter((ranking) => ranking.legal)
  }

  /**
   * Shared "nothing works" branch. Declining outright would end a negotiation
   * the owner might well have wanted, so an empty legal set counters with no
   * alternatives — which the protocol treats as "not in this window, propose
   * another" rather than "no".
   */
  protected noLegalSlots(reason: string): NegotiationDecision {
    return {
      action: 'counter',
      alternatives: [],
      rationale: reason,
      policy: this.name,
    }
  }
}

/**
 * Books the best slot without asking, within limits.
 *
 * Applies only to pairs the owner has explicitly trusted, and still refuses
 * three things: a request longer than the cap, a slot the rule layer flagged
 * with any soft violation, and anything at all when no legal slot exists.
 */
export class AutoAcceptPolicy extends NegotiationPolicy {
  readonly name = 'auto_accept'

  constructor(
    private readonly maxAutoAcceptMinutes: number = DEFAULT_AUTO_ACCEPT_MAX_MINUTES,
    private readonly counterAlternatives: number = DEFAULT_COUNTER_ALTERNATIVES,
  ) {
    super()
  }

  decide(input: PolicyInput): NegotiationDecision {
    const legal = this.legal(input)
    if (legal.length === 0) {
      return this.noLegalSlots('No time in the requested window clears your calendar, hours, and buffer.')
    }

    if (input.intent.durationMinutes > this.maxAutoAcceptMinutes) {
      return {
        action: 'ask_owner',
        slot: legal[0].slot,
        alternatives: legal.slice(0, this.counterAlternatives).map((ranking) => ranking.slot),
        rationale: `${input.intent.durationMinutes} minutes is longer than the ${this.maxAutoAcceptMinutes}-minute auto-booking limit, so this needs your say-so.`,
        policy: this.name,
      }
    }

    const best = legal[0]
    if (best.violations.length > 0) {
      return {
        action: 'ask_owner',
        slot: best.slot,
        alternatives: legal.slice(0, this.counterAlternatives).map((ranking) => ranking.slot),
        rationale: `The best available time still pushes past your usual limits (${best.violations.join(', ')}).`,
        policy: this.name,
      }
    }

    return {
      action: 'accept',
      slot: best.slot,
      rationale: best.rationale ?? 'Clears your calendar, working hours, and buffer with room on the day.',
      policy: this.name,
    }
  }
}

/**
 * Never books; always answers with times that work.
 *
 * The default for an established pair without explicit auto-book trust, and
 * the natural response to an incoming proposal whose own suggested times all
 * collide.
 */
export class CounterProposePolicy extends NegotiationPolicy {
  readonly name = 'counter_propose'

  constructor(private readonly alternatives: number = DEFAULT_COUNTER_ALTERNATIVES) {
    super()
  }

  decide(input: PolicyInput): NegotiationDecision {
    const legal = this.legal(input)
    if (legal.length === 0) {
      return this.noLegalSlots('None of the proposed times are free; suggest a different window.')
    }

    const offered = legal.slice(0, this.alternatives)
    return {
      action: 'counter',
      slot: offered[0].slot,
      alternatives: offered.map((ranking) => ranking.slot),
      rationale: offered[0].rationale
        ?? `Offering ${offered.length} time${offered.length === 1 ? '' : 's'} that clear your calendar and buffer.`,
      policy: this.name,
    }
  }
}

/**
 * Surfaces everything to the human, with the ranking already done.
 *
 * Used for irreversible actions and for pairs the owner has not trusted to act
 * unattended. The agent still does the work — it just does not commit. The
 * owner sees an ordered shortlist and a reason, not a raw calendar diff.
 */
export class AskOwnerPolicy extends NegotiationPolicy {
  readonly name = 'ask_owner'

  constructor(private readonly shortlist: number = DEFAULT_COUNTER_ALTERNATIVES) {
    super()
  }

  decide(input: PolicyInput): NegotiationDecision {
    const legal = this.legal(input)
    if (legal.length === 0) {
      return {
        action: 'ask_owner',
        alternatives: [],
        rationale: 'Nothing in the requested window is free — decide whether to widen it or decline.',
        policy: this.name,
      }
    }

    const offered = legal.slice(0, this.shortlist)
    return {
      action: 'ask_owner',
      slot: offered[0].slot,
      alternatives: offered.map((ranking) => ranking.slot),
      rationale: offered[0].rationale
        ?? `${offered.length} workable time${offered.length === 1 ? '' : 's'} found — pick one and I'll book it.`,
      policy: this.name,
    }
  }
}

/** Refuses without consulting the owner. For revoked or blocked pairs. */
export class DeclinePolicy extends NegotiationPolicy {
  readonly name = 'decline'

  decide(): NegotiationDecision {
    return {
      action: 'decline',
      rationale: 'This agent is not permitted to schedule with that peer.',
      policy: this.name,
    }
  }
}

/**
 * Map a stored trust level onto the policy that enforces it.
 *
 * `irreversible` deliberately routes to AskOwnerPolicy rather than declining:
 * the action needs a human, not a refusal.
 */
export function selectNegotiationPolicy(
  trustLevel: NegotiationTrustLevel,
  options: { maxAutoAcceptMinutes?: number; alternatives?: number } = {},
): NegotiationPolicy {
  switch (trustLevel) {
    case 'auto':
      return new AutoAcceptPolicy(options.maxAutoAcceptMinutes, options.alternatives)
    case 'confirm':
      return new CounterProposePolicy(options.alternatives)
    case 'irreversible':
      return new AskOwnerPolicy(options.alternatives)
    case 'deny':
      return new DeclinePolicy()
  }
}
