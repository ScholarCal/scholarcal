import { describe, expect, it } from 'vitest'
import { checkFeatureAccess, getFeatureLimit, tierAtLeast } from './gates'

describe('billing gates', () => {
  describe('checkFeatureAccess', () => {
    it('TC-BG-01: free tier cannot access study_tracker_advanced', () => {
      const r = checkFeatureAccess('free', 'study_tracker_advanced')
      expect(r.allowed).toBe(false)
      expect(r.limit).toBe(0)
    })

    it('TC-BG-02: pro tier can access study_tracker_advanced', () => {
      const r = checkFeatureAccess('pro', 'study_tracker_advanced')
      expect(r.allowed).toBe(true)
    })

    it('TC-BG-03: free tier gmail_send limit is 3', () => {
      const r = checkFeatureAccess('free', 'gmail_send', 0)
      expect(r.allowed).toBe(true)
      expect(r.limit).toBe(3)
      expect(r.remaining).toBe(3)
    })

    it('TC-BG-04: free tier gmail_send denied at limit', () => {
      const r = checkFeatureAccess('free', 'gmail_send', 3)
      expect(r.allowed).toBe(false)
      expect(r.remaining).toBe(0)
    })

    it('TC-BG-05: max tier uses the 250-call weekly AI scheduling limit', () => {
      const r = checkFeatureAccess('max', 'ai_scheduling', 249)
      expect(r.allowed).toBe(true)
      expect(r.limit).toBe(250)
      expect(r.remaining).toBe(1)

      const exhausted = checkFeatureAccess('max', 'ai_scheduling', 250)
      expect(exhausted.allowed).toBe(false)
      expect(exhausted.reason).toContain('250 per week')
    })

    it('TC-BG-06: dev tier has unlimited access to everything', () => {
      const r = checkFeatureAccess('dev', 'gmail_clean', 99999)
      expect(r.allowed).toBe(true)
      expect(r.remaining).toBeNull()
    })

    it('TC-BG-07: free tier has no LLM triage access', () => {
      const r = checkFeatureAccess('free', 'inbox_triage_llm')
      expect(r.allowed).toBe(false)
    })

    it('TC-BG-08: pro tier gmail_clean limit is 100', () => {
      const r = checkFeatureAccess('pro', 'gmail_clean', 50)
      expect(r.allowed).toBe(true)
      expect(r.remaining).toBe(50)
    })
  })

  describe('getFeatureLimit', () => {
    it('TC-BG-09: returns 0 for blocked features', () => {
      expect(getFeatureLimit('free', 'study_tracker_advanced')).toBe(0)
    })

    it('TC-BG-10: reads AI scheduling allowances from the weekly catalog', () => {
      expect(getFeatureLimit('free', 'ai_scheduling')).toBe(10)
      expect(getFeatureLimit('pro', 'ai_scheduling')).toBe(60)
      expect(getFeatureLimit('max', 'ai_scheduling')).toBe(250)
      expect(getFeatureLimit('team_pro', 'ai_scheduling')).toBe(60)
      expect(getFeatureLimit('team_max', 'ai_scheduling')).toBe(250)
      expect(getFeatureLimit('dev', 'ai_scheduling')).toBe(-1)
    })
  })

  describe('tierAtLeast', () => {
    it('TC-BG-11: free is not at least pro', () => {
      expect(tierAtLeast('free', 'pro')).toBe(false)
    })

    it('TC-BG-12: pro is at least pro', () => {
      expect(tierAtLeast('pro', 'pro')).toBe(true)
    })

    it('TC-BG-13: max is at least pro', () => {
      expect(tierAtLeast('max', 'pro')).toBe(true)
    })

    it('TC-BG-14: dev is always at least anything', () => {
      expect(tierAtLeast('dev', 'max')).toBe(true)
    })
  })
})
