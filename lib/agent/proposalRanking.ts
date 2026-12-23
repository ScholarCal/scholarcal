/**
 * Ordering the times an agent puts in front of a peer.
 *
 * `AlternativeTimeFinder` answers "when is this owner free", which is a search
 * problem and stays where it is. This answers the separate question of which
 * of those free times should lead the proposal — a judgement problem, and the
 * reason the two are different modules rather than one bigger function.
 *
 * Kept off the negotiation path's critical route on purpose: ranking is an
 * improvement to a list that is already correct, so every failure here returns
 * the input order untouched. A proposal going out in a less-good order is a
 * small loss; a proposal not going out because the ranker threw is a real one.
 */

import { isAiAllowed } from '@/lib/privacy/aiConsent'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LocalEventsSource, buildAvailabilityProfile } from './availabilityProfile'
import { createAnthropicRankerTransport, hasAnthropicCredentials } from './rankers/anthropicTransport'
import { CompositeRanker } from './rankers/compositeRanker'
import { LlmSlotRanker } from './rankers/llmSlotRanker'
import { RuleBasedRanker } from './rankers/ruleBasedRanker'
import type { NegotiationIntent } from './rankers/types'
import { loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import type { TimeSlot } from '@/lib/gatekeeper/alternativeFinder'

export type RankedProposal = {
  slots: TimeSlot[]
  /** Per-slot reasoning, aligned by index with `slots`. */
  rationales: Array<string | null>
  /** True when the model layer was unavailable and rules decided the order. */
  degraded: boolean
}

async function loadTimezone(db: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await (db as any).from('user_settings')
      .select('timezone').eq('user_id', userId).maybeSingle()
    const timezone = data?.timezone
    return typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'UTC'
  } catch {
    return 'UTC'
  }
}

/**
 * Which model reasons about the ordering.
 *
 * Defaults to OpenAI so an existing deployment keeps behaving as it did; set
 * AGENT_RANKER_PROVIDER=anthropic to route this one call to Claude. Falling
 * back when the key is missing rather than throwing is deliberate — a
 * misconfigured provider should cost the reasoning layer, not the proposal.
 *
 * The Anthropic path gets a longer budget: current models think before
 * answering, and a timeout here silently discards the ranking it was configured
 * to produce.
 */
function reasonerOptions(): { transport?: ReturnType<typeof createAnthropicRankerTransport>; timeoutMs?: number } {
  const provider = process.env.AGENT_RANKER_PROVIDER?.trim().toLowerCase()
  if (provider !== 'anthropic' || !hasAnthropicCredentials()) return {}
  return { transport: createAnthropicRankerTransport(), timeoutMs: 25_000 }
}

/**
 * Reorder candidate slots best-first for this owner.
 *
 * `enableModel` defaults to false so the caller decides whether a network hop
 * is acceptable at that point in the flow — an interactive "propose a meeting"
 * can afford it; a batch processor draining a queue generally cannot.
 */
export async function rankProposalSlots(input: {
  db: SupabaseClient
  userId: string
  candidates: TimeSlot[]
  window: { start: string; end: string }
  intent: NegotiationIntent
  enableModel?: boolean
  onDegraded?: (reason: string) => void
}): Promise<RankedProposal> {
  const unchanged: RankedProposal = {
    slots: input.candidates,
    rationales: input.candidates.map(() => null),
    degraded: true,
  }
  if (input.candidates.length < 2) {
    return { ...unchanged, degraded: false }
  }

  try {
    const [preferences, timezone] = await Promise.all([
      loadSchedulingPreferences(input.db, input.userId),
      loadTimezone(input.db, input.userId),
    ])
    const profile = await buildAvailabilityProfile({
      source: new LocalEventsSource(input.db as any, input.userId),
      window: input.window,
      timezone,
      preferences,
    })

    const rules = new RuleBasedRanker(profile)
    const reasoner = input.enableModel && await isAiAllowed(input.userId) ? new LlmSlotRanker(profile, rules, reasonerOptions()) : null
    const composite = new CompositeRanker(rules, reasoner, {
      ...(input.onDegraded ? { onDegraded: input.onDegraded } : {}),
    })

    const ranked = await composite.rankReasoned(input.candidates, input.intent)

    // Illegal candidates are dropped here rather than merely demoted. The
    // finder produced them from a coarser view; now that the owner's hours,
    // buffer, and daily load have been applied, offering one to a peer would
    // be proposing a time this agent already knows its owner cannot take.
    const legal = ranked.filter((entry) => entry.legal)
    if (legal.length === 0) return unchanged

    return {
      slots: legal.map((entry) => entry.slot),
      rationales: legal.map((entry) => entry.rationale ?? null),
      degraded: composite.degradation().degraded,
    }
  } catch {
    return unchanged
  }
}
