import { describe, expect, it } from 'vitest'
import {
  scheduleUploadAction,
  CHECKLIST_DISMISSED_MARK,
  CHECKLIST_RELOAD_EVENTS,
  INVITE_SHARED_MARK,
  canStartFeatureTour,
  deriveGettingStarted,
  replayKeepingMarks,
  shouldShowChecklistCard,
  withProgressMark,
  type GettingStartedData,
} from './gettingStarted'
import { patchSettingsSchema } from '@/lib/settings/schema'
import { WalkthroughProgress } from './walkthrough/WalkthroughProgress'
import { LEGACY_STEP_MAP, WALKTHROUGH_STEPS } from './walkthrough/steps'
import { GETTING_STARTED_CHANGED_EVENT, SCHEDULE_IMPORTED_EVENT } from './walkthrough/events'

const empty: GettingStartedData = {
  connections: [],
  subscriptions: [],
  scheduleUploads: 0,
  settings: { birthday: null, feed_token: null, walkthrough_progress: null },
  notifications: { granted: false },
}

const done = (data: GettingStartedData) =>
  Object.fromEntries(deriveGettingStarted(data).map((item) => [item.id, item.done]))

describe('Getting started checklist (ONB-009)', () => {
  it('TC-GS-01: lists the optional setup the intro left out, nothing done for a new account', () => {
    expect(deriveGettingStarted(empty).map((item) => item.id)).toEqual([
      'upload-schedule', 'agent-schedule', 'connect-canvas', 'birthday', 'notifications', 'feed-url', 'invite-friends',
    ])
    expect(Object.values(done(empty)).every((value) => value === false)).toBe(true)
  })

  it('TC-GS-02: ticks each item from data the app already stores', () => {
    const ticked = done({
      connections: [{ provider: 'canvas', status: 'active' }],
      subscriptions: [],
      scheduleUploads: 1,
      settings: {
        birthday: '2004-03-09',
        feed_token: 'tok',
        walkthrough_progress: { current_step_id: null, completed: [INVITE_SHARED_MARK], skipped: [] },
      },
      notifications: { granted: true },
    })
    expect(ticked).toEqual({
      'upload-schedule': true, 'agent-schedule': false, 'connect-canvas': true, birthday: true,
      notifications: true, 'feed-url': true, 'invite-friends': true,
    })
  })

  it('TC-GS-03: Canvas counts through its iCal feed too; inactive connections do not count', () => {
    expect(done({ ...empty, subscriptions: [{ name: null, feed_url: 'https://fau.instructure.com/feeds/calendars/user_x.ics' }] })['connect-canvas']).toBe(true)
    expect(done({ ...empty, connections: [{ provider: 'canvas', status: 'revoked' }] })['connect-canvas']).toBe(false)
  })

  it('TC-GS-04: the old intro\'s upload and invite steps still tick the items', () => {
    const old = { current_step_id: null, completed: ['upload-schedule', 'invite-friends'], skipped: [] }
    const ticked = done({ ...empty, settings: { walkthrough_progress: old } })
    expect(ticked['upload-schedule']).toBe(true)
    expect(ticked['invite-friends']).toBe(true)
  })

  it('TC-GS-05: no reminders item where the Notifications API is missing', () => {
    expect(deriveGettingStarted({ ...empty, notifications: null }).map((item) => item.id)).not.toContain('notifications')
  })

  it('TC-GS-06: the dashboard card hides during the intro, once dismissed, and when all is done', () => {
    const items = deriveGettingStarted(empty)
    expect(shouldShowChecklistCard(items, null, false)).toBe(true)
    expect(shouldShowChecklistCard(items, null, true)).toBe(false)
    expect(shouldShowChecklistCard(items, withProgressMark(null, CHECKLIST_DISMISSED_MARK), false)).toBe(false)
    expect(shouldShowChecklistCard(items.map((item) => ({ ...item, done: true })), null, false)).toBe(false)
  })

  it('TC-GS-07: marks keep the intro bookmark and a valid stored shape', () => {
    const bookmark = { current_step_id: 'connect-calendars', completed: ['agent-greeting'], skipped: [] }
    const marked = withProgressMark(bookmark, INVITE_SHARED_MARK)
    expect(marked).toEqual({ current_step_id: 'connect-calendars', completed: ['agent-greeting', INVITE_SHARED_MARK], skipped: [] })
    expect(withProgressMark(marked, INVITE_SHARED_MARK)).toEqual(marked)
    expect(patchSettingsSchema.safeParse({ walkthrough_progress: marked }).success).toBe(true)
    expect(withProgressMark('garbage', 'x')).toEqual({ current_step_id: null, completed: ['x'], skipped: [] })
  })

  it('TC-GS-08: replaying the intro keeps checklist marks but still shows every screen', () => {
    const stored = { current_step_id: null, completed: ['agent-greeting', 'upload-schedule', INVITE_SHARED_MARK, CHECKLIST_DISMISSED_MARK], skipped: [] }
    const replay = replayKeepingMarks(stored, WALKTHROUGH_STEPS[0].id)
    expect(replay).toEqual({ current_step_id: 'agent-greeting', completed: [INVITE_SHARED_MARK, CHECKLIST_DISMISSED_MARK], skipped: [] })
    const env = { notificationsSupported: true, contactPickerSupported: false, isNative: false }
    let progress = WalkthroughProgress.resume(replay, WALKTHROUGH_STEPS, env, LEGACY_STEP_MAP)
    const seen: string[] = []
    while (!progress.isFinished) { seen.push(progress.currentStepId!); progress = progress.complete() }
    expect(seen).toEqual(WALKTHROUGH_STEPS.map((step) => step.id))
  })

  it('TC-GS-09: a schedule upload from the sidebar re-reads the checklist, so the card ticks without a reload', () => {
    expect(CHECKLIST_RELOAD_EVENTS).toContain(SCHEDULE_IMPORTED_EVENT)
    expect(CHECKLIST_RELOAD_EVENTS).toContain(GETTING_STARTED_CHANGED_EVENT)
  })

  it('TC-GS-10: "Take the feature tour" is offered only once the intro is out of the way', () => {
    expect(canStartFeatureTour(null)).toBe(false)
    expect(canStartFeatureTour({ welcome_guide_version: 0, walkthrough_progress: null })).toBe(false)
    expect(canStartFeatureTour({ welcome_guide_version: 2, walkthrough_progress: { current_step_id: 'connect-calendars', completed: [], skipped: [] } })).toBe(false)
    expect(canStartFeatureTour({ welcome_guide_version: 2, walkthrough_progress: { current_step_id: null, completed: [], skipped: [] } })).toBe(true)
  })
})

it('keeps the agent step distinct from old uploads and preserves it on replay', () => {
  const data = { ...empty, scheduleUploads: 1 }
  expect(deriveGettingStarted(data).find(i => i.id === 'agent-schedule')?.done).toBe(false)
  const progress = replayKeepingMarks({ completed: ['agent-schedule', INVITE_SHARED_MARK] }, 'agent-greeting')
  expect(progress.completed).toEqual(['agent-schedule', INVITE_SHARED_MARK])
  expect(deriveGettingStarted({ ...data, settings: { walkthrough_progress: progress } }).find(i => i.id === 'agent-schedule')?.done).toBe(true)
})

it('TC-GS-11: keeps upload pending until the dashboard and sidebar are ready', () => {
  expect(scheduleUploadAction('/settings', true, false)).toBe('navigate')
  expect(scheduleUploadAction('/dashboard', true, false)).toBe('open-sidebar')
  expect(scheduleUploadAction('/dashboard', true, true)).toBe('focus-upload')
  expect(scheduleUploadAction('/dashboard', false, true)).toBeNull()
})
