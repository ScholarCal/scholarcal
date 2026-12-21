import { describe, expect, it } from 'vitest'
import { AvailabilityProfile } from './availabilityProfile'
import {
  AskOwnerPolicy,
  AutoAcceptPolicy,
  CounterProposePolicy,
  DeclinePolicy,
  DEFAULT_AUTO_ACCEPT_MAX_MINUTES,
  selectNegotiationPolicy,
  type PolicyInput,
} from './negotiationPolicy'
import { RuleBasedRanker } from './rankers/ruleBasedRanker'
import type { NegotiationIntent } from './rankers/types'

const WINDOW = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-06T00:00:00.000Z' }

const MONDAY = { start: '2026-08-03T10:00:00.000Z', end: '2026-08-03T11:00:00.000Z' }
const TUESDAY = { start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T11:00:00.000Z' }
const WEDNESDAY = { start: '2026-08-05T10:00:00.000Z', end: '2026-08-05T11:00:00.000Z' }
const THREE_AM = { start: '2026-08-04T03:00:00.000Z', end: '2026-08-04T04:00:00.000Z' }

const INTENT: NegotiationIntent = { title: 'Coffee', durationMinutes: 60 }

function input(
  candidates: Array<{ start: string; end: string }>,
  overrides: { busy?: Array<{ start: string; end: string }>; intent?: Partial<NegotiationIntent> } = {},
): PolicyInput {
  const profile = new AvailabilityProfile({
    timezone: 'UTC',
    window: WINDOW,
    busy: overrides.busy ?? [],
    generatedAt: '2026-08-03T00:00:00.000Z',
  })
  const ranked = new RuleBasedRanker(profile)
    .rankWithReasons(candidates)
    .map((ranking) => ({ ...ranking, decidedBy: 'rules' as const }))

  return { ranked, profile, intent: { ...INTENT, ...overrides.intent } }
}

describe('AutoAcceptPolicy', () => {
  it('TC-NP-01: books the best legal slot without asking', () => {
    const decision = new AutoAcceptPolicy().decide(input([MONDAY, TUESDAY]))

    expect(decision.action).toBe('accept')
    expect(decision.slot).toBeDefined()
  })

  it('TC-NP-02: refuses to auto-book a request longer than the cap', () => {
    // The Hanna case: a four-hour call is legal, and still not something an
    // agent should commit to unattended.
    const decision = new AutoAcceptPolicy().decide(input(
      [{ start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T14:00:00.000Z' }],
      { intent: { durationMinutes: 240 } },
    ))

    expect(decision.action).toBe('ask_owner')
    expect(decision.rationale).toContain(String(DEFAULT_AUTO_ACCEPT_MAX_MINUTES))
    expect(decision.slot).toBeDefined()
  })

  it('TC-NP-03: asks rather than books when the only option carries a soft violation', () => {
    const decision = new AutoAcceptPolicy().decide(input(
      [{ start: '2026-08-03T17:00:00.000Z', end: '2026-08-03T19:00:00.000Z' }],
      { busy: [{ start: '2026-08-03T09:00:00.000Z', end: '2026-08-03T16:00:00.000Z' }] },
    ))

    expect(decision.action).toBe('ask_owner')
    expect(decision.rationale).toContain('daily_cap')
  })

  it('TC-NP-04: counters with no alternatives when nothing is legal', () => {
    const decision = new AutoAcceptPolicy().decide(input([THREE_AM]))

    expect(decision.action).toBe('counter')
    expect(decision.alternatives).toEqual([])
  })

  it('TC-NP-05: never books an illegal slot even when it is the only candidate', () => {
    const decision = new AutoAcceptPolicy().decide(input([THREE_AM]))

    expect(decision.action).not.toBe('accept')
    expect(decision.slot).toBeUndefined()
  })
})

describe('CounterProposePolicy', () => {
  it('TC-NP-06: offers a shortlist and never accepts', () => {
    const decision = new CounterProposePolicy().decide(input([MONDAY, TUESDAY, WEDNESDAY]))

    expect(decision.action).toBe('counter')
    expect(decision.alternatives).toHaveLength(3)
    expect(decision.slot).toEqual(decision.alternatives![0])
  })

  it('TC-NP-07: caps the shortlist length', () => {
    const decision = new CounterProposePolicy(2).decide(input([MONDAY, TUESDAY, WEDNESDAY]))

    expect(decision.alternatives).toHaveLength(2)
  })

  it('TC-NP-08: excludes illegal candidates from what it offers', () => {
    const decision = new CounterProposePolicy().decide(input([THREE_AM, MONDAY]))

    expect(decision.alternatives).toEqual([MONDAY])
  })
})

describe('AskOwnerPolicy', () => {
  it('TC-NP-09: surfaces a ranked shortlist without committing', () => {
    const decision = new AskOwnerPolicy().decide(input([MONDAY, TUESDAY]))

    expect(decision.action).toBe('ask_owner')
    expect(decision.alternatives).toHaveLength(2)
  })

  it('TC-NP-10: still asks when nothing is legal, rather than declining for the owner', () => {
    const decision = new AskOwnerPolicy().decide(input([THREE_AM]))

    expect(decision.action).toBe('ask_owner')
    expect(decision.alternatives).toEqual([])
  })
})

describe('selectNegotiationPolicy', () => {
  it('TC-NP-11: maps stored trust levels onto the enforcing policy', () => {
    expect(selectNegotiationPolicy('auto')).toBeInstanceOf(AutoAcceptPolicy)
    expect(selectNegotiationPolicy('confirm')).toBeInstanceOf(CounterProposePolicy)
    expect(selectNegotiationPolicy('irreversible')).toBeInstanceOf(AskOwnerPolicy)
    expect(selectNegotiationPolicy('deny')).toBeInstanceOf(DeclinePolicy)
  })

  it('TC-NP-12: an irreversible action reaches a human instead of being refused', () => {
    const decision = selectNegotiationPolicy('irreversible').decide(input([MONDAY]))

    expect(decision.action).toBe('ask_owner')
    expect(decision.action).not.toBe('decline')
  })

  it('TC-NP-13: a denied pair is refused without consulting the owner', () => {
    const decision = selectNegotiationPolicy('deny').decide(input([MONDAY]))

    expect(decision.action).toBe('decline')
    expect(decision.slot).toBeUndefined()
  })

  it('TC-NP-14: the auto-accept cap is configurable per pair', () => {
    const decision = selectNegotiationPolicy('auto', { maxAutoAcceptMinutes: 480 }).decide(input(
      [{ start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T14:00:00.000Z' }],
      { intent: { durationMinutes: 240 } },
    ))

    expect(decision.action).toBe('accept')
  })
})
