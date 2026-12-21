import { describe, expect, it, vi } from 'vitest'
import { AvailabilityProfile } from '../availabilityProfile'
import { CompositeRanker } from './compositeRanker'
import { LlmSlotRanker } from './llmSlotRanker'
import { RuleBasedRanker } from './ruleBasedRanker'
import type { NegotiationIntent, ReasonedSlotRanker } from './types'

const WINDOW = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-06T00:00:00.000Z' }

const MONDAY = { start: '2026-08-03T10:00:00.000Z', end: '2026-08-03T11:00:00.000Z' }
const TUESDAY = { start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T11:00:00.000Z' }
const WEDNESDAY = { start: '2026-08-05T10:00:00.000Z', end: '2026-08-05T11:00:00.000Z' }
const THREE_AM = { start: '2026-08-04T03:00:00.000Z', end: '2026-08-04T04:00:00.000Z' }

const BUSY = [{ start: '2026-08-03T16:00:00.000Z', end: '2026-08-03T20:00:00.000Z' }]

const INTENT: NegotiationIntent = { title: 'FaceTime with Hanna', durationMinutes: 60 }

function build(reasoner: ReasonedSlotRanker | null, onDegraded?: (reason: string) => void) {
  const profile = new AvailabilityProfile({
    timezone: 'UTC',
    window: WINDOW,
    busy: BUSY,
    generatedAt: '2026-08-03T00:00:00.000Z',
  })
  const rules = new RuleBasedRanker(profile)
  return {
    profile,
    rules,
    composite: new CompositeRanker(rules, reasoner, onDegraded ? { onDegraded } : {}),
  }
}

/** A reasoner that reverses the rule order, so its effect is unmistakable. */
const reversing: ReasonedSlotRanker = {
  rankReasoned: async (candidates) => {
    const profile = new AvailabilityProfile({
      timezone: 'UTC', window: WINDOW, busy: BUSY, generatedAt: '2026-08-03T00:00:00.000Z',
    })
    return new RuleBasedRanker(profile)
      .rankWithReasons(candidates)
      .reverse()
      .map((ranking) => ({ ...ranking, decidedBy: 'model' as const, rationale: 'model choice' }))
  },
}

describe('CompositeRanker success path', () => {
  it('TC-CR-01: uses the model ordering when the reasoner succeeds', async () => {
    const { composite } = build(reversing)

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY, WEDNESDAY], INTENT)

    expect(ranked[0].decidedBy).toBe('model')
    expect(composite.degradation().degraded).toBe(false)
  })

  it('TC-CR-02: falls straight through to rules when no reasoner is configured', async () => {
    const { composite } = build(null)

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY], INTENT)

    expect(ranked.every((entry) => entry.decidedBy === 'rules')).toBe(true)
    expect(composite.degradation().degraded).toBe(false)
  })
})

describe('CompositeRanker degradation', () => {
  const failing = (message: string): ReasonedSlotRanker => ({
    rankReasoned: async () => { throw new Error(message) },
  })

  it('TC-CR-03: a model timeout degrades to the rule ordering, not to an error', async () => {
    const onDegraded = vi.fn()
    const { composite, rules } = build(failing('The operation was aborted'), onDegraded)

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY, WEDNESDAY], INTENT)

    expect(ranked.map((entry) => entry.slot)).toEqual(
      rules.rankWithReasons([MONDAY, TUESDAY, WEDNESDAY]).map((entry) => entry.slot),
    )
    expect(ranked.every((entry) => entry.decidedBy === 'rules')).toBe(true)
    expect(composite.degradation()).toEqual({ degraded: true, reason: 'The operation was aborted' })
    expect(onDegraded).toHaveBeenCalledWith('The operation was aborted')
  })

  it('TC-CR-04: a missing API key degrades rather than failing the negotiation', async () => {
    const { composite } = build(failing('OPENAI_API_KEY is not configured'))

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY], INTENT)

    expect(ranked).toHaveLength(2)
    expect(composite.degradation().degraded).toBe(true)
  })

  it('TC-CR-05: catches a reasoner that returns a slot it was never given', async () => {
    const smuggling: ReasonedSlotRanker = {
      rankReasoned: async () => [{
        slot: { start: '2026-08-09T02:00:00.000Z', end: '2026-08-09T03:00:00.000Z' },
        score: 1,
        hasConflict: false,
        violations: [],
        legal: true,
        decidedBy: 'model' as const,
      }],
    }
    const { composite } = build(smuggling)

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY], INTENT)

    // The smuggled slot is gone entirely; only the real candidates come back.
    expect(ranked).toHaveLength(2)
    expect(ranked.map((entry) => entry.slot.start).sort()).toEqual([MONDAY.start, TUESDAY.start])
    expect(ranked.every((entry) => entry.decidedBy === 'rules')).toBe(true)
    expect(composite.degradation().reason).toContain('not a candidate')
  })

  it('TC-CR-06: catches a reasoner that silently drops a candidate', async () => {
    const dropping: ReasonedSlotRanker = {
      rankReasoned: async (candidates) => [{
        slot: candidates[0],
        score: 1,
        hasConflict: false,
        violations: [],
        legal: true,
        decidedBy: 'model' as const,
      }],
    }
    const { composite } = build(dropping)

    const ranked = await composite.rankReasoned([MONDAY, TUESDAY], INTENT)

    expect(ranked).toHaveLength(2)
    expect(composite.degradation().reason).toContain('different number of slots')
  })
})

describe('CompositeRanker end to end with LlmSlotRanker', () => {
  it('TC-CR-07: a malformed model response still yields a legal, ordered result', async () => {
    const profile = new AvailabilityProfile({
      timezone: 'UTC', window: WINDOW, busy: BUSY, generatedAt: '2026-08-03T00:00:00.000Z',
    })
    const rules = new RuleBasedRanker(profile)
    const llm = new LlmSlotRanker(profile, rules, { transport: async () => 'total nonsense' })
    const composite = new CompositeRanker(rules, llm)

    const best = await composite.bestReasonedSlot([THREE_AM, MONDAY, TUESDAY], INTENT)

    expect(best).not.toBeNull()
    expect(best!.legal).toBe(true)
    expect(best!.slot).not.toEqual(THREE_AM)
    expect(composite.degradation().degraded).toBe(true)
  })

  it('TC-CR-08: bestReasonedSlot returns null when nothing is legal', async () => {
    const { composite } = build(null)

    expect(await composite.bestReasonedSlot([THREE_AM], INTENT)).toBeNull()
  })
})
