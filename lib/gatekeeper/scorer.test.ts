import { describe, expect, it } from 'vitest'
import { scoreMeetingRequest, MeetingScorer, type MeetingRequest, type ScoringContext } from './scorer'

// ── Helpers ──────────────────────────────────────────────────────────

const BASE_REQUEST: MeetingRequest = {
  organizerEmail: 'alice@example.com',
  organizerName: 'Alice',
  title: 'Sync Meeting',
  proposedStart: '2026-03-10T10:00:00Z',
  proposedEnd: '2026-03-10T11:00:00Z',
}

function makeContext(overrides: Partial<ScoringContext> = {}): ScoringContext {
  return {
    contactRelationship: 'known',
    existingEventCount: 3,
    conflictCount: 0,
    totalMeetingMinutes: 120,
    maxMeetingHours: 6,
    ruleMatches: [],
    ...overrides,
  }
}

describe('scoreMeetingRequest', () => {
  it('TC-SC-01: known frequent contact yields high contact score', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      contactRelationship: 'known_frequent',
    }))
    expect(result.factors.contactScore).toBe(1.0)
    expect(result.priority).toBeGreaterThan(0.6)
  })

  it('TC-SC-02: unknown contact yields low contact score', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      contactRelationship: 'unknown',
    }))
    expect(result.factors.contactScore).toBe(0.2)
  })

  it('TC-SC-03: day with many meetings yields low schedule score', () => {
    // 5h of meetings out of 6h max → loadRatio ~0.83 → scheduleScore ~0.17
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      totalMeetingMinutes: 300,
      maxMeetingHours: 6,
    }))
    expect(result.factors.scheduleScore).toBeLessThan(0.2)
  })

  it('TC-SC-04: conflict penalty applied when conflicts exist', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      conflictCount: 2,
    }))
    expect(result.factors.conflictPenalty).toBe(0.8) // 2 * 0.4
    expect(result.recommendedAction).toBe('needs_review')
    expect(result.reasoning).toContain('Conflicts with 2 existing events')
  })

  it('TC-SC-05: block rule forces decline', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      ruleMatches: [{ action: 'block', reason: 'No meetings on focus days' }],
    }))
    expect(result.recommendedAction).toBe('decline')
    expect(result.factors.ruleScore).toBe(0)
    expect(result.reasoning).toContain('Blocked by rule')
  })

  it('TC-SC-06: allow rule boosts rule score', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      ruleMatches: [{ action: 'allow', reason: 'VIP contact' }],
    }))
    expect(result.factors.ruleScore).toBe(1.0)
  })

  it('TC-SC-07: known frequent + open schedule recommends accept', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      contactRelationship: 'known_frequent',
      totalMeetingMinutes: 60, // 1h out of 6h max → very open
      conflictCount: 0,
      ruleMatches: [],
    }))
    expect(result.recommendedAction).toBe('accept')
    expect(result.priority).toBeGreaterThanOrEqual(0.7)
  })

  it('TC-SC-08: unknown + packed schedule recommends needs_review', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      contactRelationship: 'unknown',
      totalMeetingMinutes: 330, // 5.5h out of 6h
      conflictCount: 0,
      ruleMatches: [],
    }))
    // Low contact (0.2), low schedule (~0.08), neutral rule (0.5), no conflict penalty
    // Priority ≈ 0.41 — below tentative threshold (0.45), lands in needs_review
    expect(result.recommendedAction).toBe('needs_review')
    expect(result.priority).toBeLessThan(0.45)
  })

  it('TC-SC-09: conflict penalty capped at 1.0', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      conflictCount: 5,
    }))
    expect(result.factors.conflictPenalty).toBe(1.0)
  })

  it('TC-SC-10: deprioritize rule lowers rule score', () => {
    const result = scoreMeetingRequest(BASE_REQUEST, makeContext({
      ruleMatches: [{ action: 'deprioritize', reason: 'Low-priority sender' }],
    }))
    expect(result.factors.ruleScore).toBe(0.2)
  })

  it('TC-SC-11: MeetingScorer.score matches scoreMeetingRequest exactly', () => {
    const context = makeContext({ conflictCount: 1 })
    const viaFunction = scoreMeetingRequest(BASE_REQUEST, context)
    const viaClass = new MeetingScorer().score(BASE_REQUEST, context)
    expect(viaClass).toEqual(viaFunction)
  })
})
