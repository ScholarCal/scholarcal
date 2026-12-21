import { describe, expect, it } from 'vitest'
import { CURRENT_WELCOME_GUIDE_VERSION, isWalkthroughDue, replayBookmark, shouldShowWelcomeGuide } from './welcomeGuide'

/**
 * The gate has two failure modes and both are bad: show the intro on every load,
 * or never show it to the people who already have an `onboarding_completed_at`
 * timestamp — which is everybody who has ever signed up.
 */
describe('shouldShowWelcomeGuide', () => {
  it('TC-WG-01: shows to an existing user who predates the column', () => {
    // The point of versioning: these users have completed the *old* onboarding
    // and would otherwise never see a rewritten intro.
    expect(shouldShowWelcomeGuide({ welcome_guide_version: 0 })).toBe(true)
    expect(shouldShowWelcomeGuide({})).toBe(true)
    expect(shouldShowWelcomeGuide({ welcome_guide_version: null })).toBe(true)
  })

  it('TC-WG-02: does not show again once completed', () => {
    expect(shouldShowWelcomeGuide({ welcome_guide_version: CURRENT_WELCOME_GUIDE_VERSION })).toBe(false)
  })

  it('TC-WG-03: does not show to someone ahead of this build', () => {
    // A user served by a newer deploy, then routed to an older one.
    expect(shouldShowWelcomeGuide({ welcome_guide_version: CURRENT_WELCOME_GUIDE_VERSION + 5 })).toBe(false)
  })

  it('TC-WG-04: shows again after the intro is revised', () => {
    expect(shouldShowWelcomeGuide({ welcome_guide_version: CURRENT_WELCOME_GUIDE_VERSION - 1 })).toBe(true)
  })

  it('TC-WG-05: stays hidden while settings are still loading', () => {
    // Null means "not fetched yet". Treating that as due would flash the intro
    // on every page load before the response lands.
    expect(shouldShowWelcomeGuide(null)).toBe(false)
    expect(shouldShowWelcomeGuide(undefined)).toBe(false)
  })

  it('TC-WG-06: treats a corrupt value as due rather than skipping', () => {
    expect(shouldShowWelcomeGuide({ welcome_guide_version: Number.NaN })).toBe(true)
  })

  it('TC-WG-12: everyone who finished the v1 guide sees the walkthrough on their next login', () => {
    // The rollout promise: every existing account, not just new signups.
    expect(CURRENT_WELCOME_GUIDE_VERSION).toBe(2)
    expect(shouldShowWelcomeGuide({ welcome_guide_version: 1 })).toBe(true)
    expect(shouldShowWelcomeGuide({ welcome_guide_version: 2 })).toBe(false)
  })
})

describe('isWalkthroughDue', () => {
  it('TC-WG-13: runs a replay across reloads, and stops once it is finished', () => {
    const finished = { welcome_guide_version: CURRENT_WELCOME_GUIDE_VERSION }
    expect(isWalkthroughDue(finished)).toBe(false)
    expect(isWalkthroughDue({ ...finished, walkthrough_progress: replayBookmark('agent-greeting') })).toBe(true)
    expect(isWalkthroughDue({
      ...finished,
      walkthrough_progress: { current_step_id: null, completed: ['agent-greeting'], skipped: [] },
    })).toBe(false)
  })

  it('TC-WG-14: is due by version alone, and never before settings load', () => {
    expect(isWalkthroughDue({ welcome_guide_version: 1, walkthrough_progress: null })).toBe(true)
    expect(isWalkthroughDue(null)).toBe(false)
  })
})
