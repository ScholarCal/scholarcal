import { describe, expect, it } from 'vitest'
import { FEATURE_TOUR_STEPS, LEGACY_STEP_MAP, WALKTHROUGH_STEPS } from './steps'
import { WalkthroughProgress } from './WalkthroughProgress'
import type { WalkthroughEnvironment } from './WalkthroughStep'
import { ASSISTANT_MESSAGE_SENT_EVENT, ASSISTANT_PREFILL_EVENT, FIRST_REQUEST_EXAMPLE } from './events'
import { formatKeys } from '@/lib/shortcuts/registry'
import { CURRENT_WELCOME_GUIDE_VERSION, isWalkthroughDue } from '@/lib/onboarding/welcomeGuide'

const browser: WalkthroughEnvironment = { notificationsSupported: true, contactPickerSupported: false, isNative: false }

describe('WALKTHROUGH_STEPS (the 4-screen intro, ONB-008)', () => {
  it('TC-WT-10: is exactly four screens, in order', () => {
    expect(WALKTHROUGH_STEPS).toHaveLength(4)
    expect(WALKTHROUGH_STEPS.map((step) => [step.id, step.label])).toEqual([
      ['agent-greeting', "Hi, I'm your agent"],
      ['connect-calendars', 'Bring your schedule in'],
      ['notifications', 'Turn on reminders'],
      ['first-assistant-request', 'Try your agent'],
    ])
  })

  it('TC-WT-11: every id is unique across the intro and the tour', () => {
    const ids = [...WALKTHROUGH_STEPS, ...FEATURE_TOUR_STEPS].map((step) => step.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('TC-WT-12: every spotlight names an app route and at least one anchor', () => {
    for (const step of [...WALKTHROUGH_STEPS, ...FEATURE_TOUR_STEPS]) {
      if (step.kind !== 'spotlight') continue
      expect(step.route.startsWith('/')).toBe(true)
      expect(step.anchors.length).toBeGreaterThan(0)
    }
  })

  it('TC-WT-13: reminders are left out where the Notifications API does not exist', () => {
    expect(WalkthroughProgress.start(WALKTHROUGH_STEPS, browser).position.total).toBe(4)
    const without = WalkthroughProgress.start(WALKTHROUGH_STEPS, { ...browser, notificationsSupported: false })
    expect(without.position.total).toBe(3)
    expect(without.complete().complete().currentStepId).toBe('first-assistant-request')
    expect(WalkthroughProgress.start(WALKTHROUGH_STEPS, { ...browser, isNative: true }).position.total).toBe(3)
  })

  it('TC-WT-14: "Try your agent" is one highlight on the chat box, prefilled, finishing when sent or skipped', () => {
    const last = WALKTHROUGH_STEPS[WALKTHROUGH_STEPS.length - 1]
    if (last.kind !== 'spotlight') throw new Error('first-assistant-request must be a spotlight')
    expect(last.route).toBe('/dashboard')
    expect(last.anchors.map((anchor) => anchor.anchor)).toEqual(['ai-chat'])
    expect(last.onStart).toEqual({ event: ASSISTANT_PREFILL_EVENT, detail: { message: FIRST_REQUEST_EXAMPLE } })
    expect(last.completesOn).toBe(ASSISTANT_MESSAGE_SENT_EVENT)
    // The other three are screens: the multi-highlight upload walk is gone.
    expect(WALKTHROUGH_STEPS.slice(0, 3).every((step) => step.kind === 'screen')).toBe(true)
  })
})

describe('FEATURE_TOUR_STEPS (the replayable feature tour)', () => {
  it('TC-WT-15: holds the old intro\'s feature spotlights, in their old order', () => {
    expect(FEATURE_TOUR_STEPS.map((step) => step.id)).toEqual([
      'calendar-views',
      'meetings',
      'videos',
      'contacts',
      'task-inbox',
      'email-tasks',
      'chat-history',
      'notes-whiteboard',
      'settings-overview',
    ])
    expect(FEATURE_TOUR_STEPS.every((step) => step.kind === 'spotlight')).toBe(true)
  })

  it('TC-WT-16: email tasks only for inbox-beta users, videos only behind their flag', () => {
    const ids = (env: WalkthroughEnvironment) => WalkthroughProgress.start(FEATURE_TOUR_STEPS, env).position.total
    expect(ids(browser)).toBe(7)
    expect(ids({ ...browser, inboxBeta: true })).toBe(8)
    expect(ids({ ...browser, videoSummaries: true })).toBe(8)
    expect(ids({ ...browser, inboxBeta: true, videoSummaries: true })).toBe(9)
    const email = FEATURE_TOUR_STEPS.find((step) => step.id === 'email-tasks')!
    expect(email.isAvailable({ ...browser, inboxBeta: false })).toBe(false)
    const videos = FEATURE_TOUR_STEPS.find((step) => step.id === 'videos')!
    expect(videos.isAvailable({ ...browser, videoSummaries: false })).toBe(false)
  })
})

describe('LEGACY_STEP_MAP (bookmarks stored by the 18-step intro)', () => {
  const OLD_IDS = [
    'agent-greeting', 'birthday', 'connect-calendars', 'upload-schedule', 'connect-canvas',
    'first-assistant-request', 'notifications', 'calendar-views', 'feed-url', 'meetings', 'videos',
    'contacts', 'task-inbox', 'email-tasks', 'chat-history', 'notes-whiteboard', 'settings-overview', 'invite-friends',
  ]

  it('TC-WT-21: every old step id either is a new screen or is mapped', () => {
    expect(OLD_IDS).toHaveLength(18)
    const current = new Set(WALKTHROUGH_STEPS.map((step) => step.id))
    for (const id of OLD_IDS) {
      expect(current.has(id) || Object.prototype.hasOwnProperty.call(LEGACY_STEP_MAP, id), id).toBe(true)
    }
    for (const target of Object.values(LEGACY_STEP_MAP)) {
      if (target !== null) expect(current.has(target)).toBe(true)
    }
  })

  it('TC-WT-22: someone who finished or skipped the old intro is not shown the new one', () => {
    // Not bumped: version 2 is what finishing or exiting the 18-step intro
    // recorded, so those people stay done.
    expect(CURRENT_WELCOME_GUIDE_VERSION).toBe(2)
    const finished = { current_step_id: null, completed: OLD_IDS.slice(0, 10), skipped: OLD_IDS.slice(10) }
    expect(isWalkthroughDue({ welcome_guide_version: 2, walkthrough_progress: finished })).toBe(false)
    const exited = { current_step_id: null, completed: ['agent-greeting'], skipped: OLD_IDS.slice(1) }
    expect(isWalkthroughDue({ welcome_guide_version: 2, walkthrough_progress: exited })).toBe(false)
  })

  it('TC-WT-23: a bookmark mid-way resumes on the equivalent screen, or as finished', () => {
    const at = (id: string, completed: string[] = []) =>
      WalkthroughProgress.resume({ current_step_id: id, completed, skipped: [] }, WALKTHROUGH_STEPS, browser, LEGACY_STEP_MAP)
    expect(at('birthday', ['agent-greeting']).currentStepId).toBe('agent-greeting')
    expect(at('upload-schedule', ['agent-greeting', 'birthday', 'connect-calendars']).currentStepId).toBe('connect-calendars')
    expect(at('connect-canvas').currentStepId).toBe('connect-calendars')
    expect(at('first-assistant-request').currentStepId).toBe('first-assistant-request')
    for (const id of ['calendar-views', 'feed-url', 'meetings', 'contacts', 'settings-overview', 'invite-friends']) {
      expect(at(id).isFinished, id).toBe(true)
    }
    // Old order ran the assistant before notifications: finishing reminders
    // does not ask for the already-sent first request again.
    expect(at('notifications', ['agent-greeting', 'connect-calendars', 'first-assistant-request']).complete().isFinished).toBe(true)
  })
})

describe('shortcut hints', () => {
  it('TC-WT-17: the views stop names the real keys, including the events sidebar toggle', () => {
    const views = FEATURE_TOUR_STEPS.find((step) => step.id === 'calendar-views')
    if (views?.kind !== 'spotlight') throw new Error('calendar-views must be a spotlight')
    expect(views.anchors.map((anchor) => anchor.anchor)).toEqual(['calendar-views', 'events-sidebar', 'shared-calendars'])
    const text = views.anchors.map((anchor) => anchor.description).join(' ')
    for (const id of ['viewMonth', 'viewWeek', 'viewDay', 'toggleEventsPanel', 'toggleSidebar'] as const) {
      expect(text).toContain(`<kbd>${formatKeys(id)}</kbd>`)
    }
    expect(text).not.toMatch(/<kbd>M<\/kbd>/)
  })
})

describe('settings overview', () => {
  it('TC-WT-18: glosses over each settings area in one short line', () => {
    const settings = FEATURE_TOUR_STEPS.find((step) => step.id === 'settings-overview')
    if (settings?.kind !== 'spotlight') throw new Error('settings-overview must be a spotlight')
    expect(settings.route).toBe('/settings')
    expect(settings.anchors.map((anchor) => anchor.anchor)).toEqual([
      'settings-general',
      'settings-integrations',
      'settings-connectors',
      'settings-notifications',
      'settings-rules',
      'settings-agents',
      'settings-account',
      'settings-billing',
    ])
    expect(settings.anchors[0].description).toMatch(/side to side/)
    expect(settings.anchors[1].description).toMatch(/Zoom/)
    for (const anchor of settings.anchors) expect(anchor.description.length).toBeLessThan(160)
  })
})
