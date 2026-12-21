import { describe, expect, it } from 'vitest'
import {
  CURRENT_MOBILE_ONBOARDING_VERSION,
  ONBOARDING_STEPS,
  connectedCalendarNote,
  nextStep,
  oauthReturnStatus,
  shouldShowOnboarding,
  showsPrimaryButton,
  stepPosition,
} from './onboardingSteps'

describe('shouldShowOnboarding', () => {
  it('TC-ONB-1: a brand new account sees the intro', () => {
    expect(shouldShowOnboarding({ mobile_onboarding_version: 0 })).toBe(true)
  })

  it('TC-ONB-2: a row predating the column sees it too', () => {
    // Every existing account is in this state, and none of them has ever been
    // asked for notification permission.
    expect(shouldShowOnboarding({})).toBe(true)
    expect(shouldShowOnboarding({ mobile_onboarding_version: null })).toBe(true)
  })

  it('TC-ONB-3: someone who finished it is not asked again', () => {
    expect(shouldShowOnboarding({
      mobile_onboarding_version: CURRENT_MOBILE_ONBOARDING_VERSION,
    })).toBe(false)
  })

  it('TC-ONB-4: settings still loading never flashes the intro', () => {
    // Defaulting to "show" here would flash the intro at everyone on every
    // cold start, before their settings arrive.
    expect(shouldShowOnboarding(null)).toBe(false)
    expect(shouldShowOnboarding(undefined)).toBe(false)
  })

  it('TC-ONB-5: a nonsense value is treated as not seen rather than as seen', () => {
    expect(shouldShowOnboarding({ mobile_onboarding_version: Number.NaN })).toBe(true)
  })
})

describe('the step list', () => {
  it('TC-ONB-6: reminders come first, because that is the permission moment', () => {
    expect(ONBOARDING_STEPS[0].id).toBe('reminders')
    expect(ONBOARDING_STEPS[0].asksPermission).toBe(true)
  })

  it('TC-ONB-7: the invitation is last', () => {
    expect(ONBOARDING_STEPS[ONBOARDING_STEPS.length - 1].id).toBe('invite')
  })

  it('TC-ONB-8: every step has a heading and body, and ids are unique', () => {
    for (const step of ONBOARDING_STEPS) {
      expect(step.title.length).toBeGreaterThan(0)
      expect(step.body.length).toBeGreaterThan(0)
    }
    expect(new Set(ONBOARDING_STEPS.map((step) => step.id)).size).toBe(ONBOARDING_STEPS.length)
  })

  it('TC-ONB-13: the contacts card explains pairing without handing out a code', () => {
    // The code lives on the Contacts screen; producing one mid-intro invites
    // someone to share it before they have anyone to share it with.
    const contacts = ONBOARDING_STEPS.find((step) => step.id === 'contacts')
    expect(contacts?.action).toBeUndefined()
  })

  it('TC-ONB-9: only the reminders step claims to ask the OS for anything', () => {
    // A step marked asksPermission gets copy warning it cannot be re-asked, so
    // marking a merely informational step would mislead.
    const asking = ONBOARDING_STEPS.filter((step) => step.asksPermission).map((step) => step.id)
    expect(asking).toEqual(['reminders'])
  })
})

describe('navigation', () => {
  it('TC-ONB-10: walks forward and stops at the end', () => {
    expect(nextStep('reminders')).toBe('calendar')
    expect(nextStep('feed')).toBe('invite')
    expect(nextStep('invite')).toBeNull()
  })

  it('TC-ONB-11: reports position for the progress line', () => {
    expect(stepPosition('reminders')).toEqual({ index: 1, total: ONBOARDING_STEPS.length })
    expect(stepPosition('invite')).toEqual({
      index: ONBOARDING_STEPS.length,
      total: ONBOARDING_STEPS.length,
    })
  })

  it('TC-ONB-12: every step is reachable by walking from the first', () => {
    const seen: string[] = ['reminders']
    let current = nextStep('reminders')
    while (current) {
      seen.push(current)
      current = nextStep(current)
    }
    expect(seen).toEqual(ONBOARDING_STEPS.map((step) => step.id))
  })
})

describe('the calendar card after OAuth (ONB-011)', () => {
  const calendar = ONBOARDING_STEPS.find((step) => step.id === 'calendar')!

  it('TC-ONB-14: a connected calendar turns the card\'s way forward into Next, not only Skip', () => {
    // Provider buttons are the action, so no primary button before connecting...
    expect(showsPrimaryButton(calendar, false)).toBe(false)
    // ...and Next once Google or Outlook is connected.
    expect(showsPrimaryButton(calendar, true)).toBe(true)
    // Other steps keep their action button; informational ones have none.
    expect(showsPrimaryButton(ONBOARDING_STEPS.find((step) => step.id === 'reminders')!, false)).toBe(true)
    expect(showsPrimaryButton(ONBOARDING_STEPS.find((step) => step.id === 'meetings')!, true)).toBe(false)
  })

  it('TC-ONB-15: says which calendar is connected, and nothing while none is', () => {
    expect(connectedCalendarNote([])).toBeNull()
    expect(connectedCalendarNote(null)).toBeNull()
    expect(connectedCalendarNote([{ provider: 'google', status: 'revoked' }, { provider: 'canvas', status: 'active' }])).toBeNull()
    expect(connectedCalendarNote([{ provider: 'google', status: 'active' }])).toMatch(/^Google is connected/)
    expect(connectedCalendarNote([{ provider: 'microsoft', status: 'active' }])).toMatch(/^Outlook is connected/)
    expect(connectedCalendarNote([{ provider: 'google', status: 'active' }, { provider: 'microsoft', status: 'active' }])).toMatch(/^Google and Outlook are connected/)
  })

  it('TC-ONB-16: recognises the native OAuth return link and its result only', () => {
    expect(oauthReturnStatus('scholarcal://oauth/google?status=connected')).toBe('connected')
    expect(oauthReturnStatus('scholarcal://oauth/microsoft?status=error&error=access_denied')).toBe('error')
    expect(oauthReturnStatus('scholarcal://auth/callback?code=x')).toBeNull()
    expect(oauthReturnStatus('https://scholarcal.com/oauth/google?status=connected')).toBeNull()
    expect(oauthReturnStatus('not a url')).toBeNull()
  })
})
