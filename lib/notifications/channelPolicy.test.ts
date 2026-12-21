import { describe, expect, it } from 'vitest'
import { resolveChannels, urgencyForContactNotification } from './channelPolicy'

const ALL_ON = {
  notify_in_app: true,
  notify_push: true,
  notify_email: true,
  notify_sms: true,
}

const DELIVERABLE = new Set(['in_app', 'push', 'email', 'sms'] as const)

describe('resolveChannels', () => {
  it('TC-CP-01: a reachable notification uses every enabled channel', () => {
    expect(resolveChannels({
      urgency: 'reachable',
      preferences: ALL_ON,
      deliverable: DELIVERABLE,
    })).toEqual(['in_app', 'push', 'email', 'sms'])
  })

  it('TC-CP-02: a standard notification never escalates to SMS', () => {
    expect(resolveChannels({
      urgency: 'standard',
      preferences: ALL_ON,
      deliverable: DELIVERABLE,
    })).toEqual(['in_app', 'push', 'email'])
  })

  it('TC-CP-03: ambient stays in-app even with everything enabled', () => {
    expect(resolveChannels({
      urgency: 'ambient',
      preferences: ALL_ON,
      deliverable: DELIVERABLE,
    })).toEqual(['in_app'])
  })

  it('TC-CP-04: in-app survives when the user disabled everything', () => {
    // A notification with no surviving channel is one that silently never
    // happened — the failure this module exists to prevent.
    expect(resolveChannels({
      urgency: 'reachable',
      preferences: {
        notify_in_app: false, notify_push: false, notify_email: false, notify_sms: false,
      },
      deliverable: DELIVERABLE,
    })).toEqual(['in_app'])
  })

  it('TC-CP-05: every non-in-app channel is strictly opt-in', () => {
    expect(resolveChannels({
      urgency: 'reachable',
      preferences: {},
      deliverable: DELIVERABLE,
    })).toEqual(['in_app'])
  })

  it('TC-CP-06: an undeliverable channel is dropped even when enabled', () => {
    // SMS is on, but no verified phone number exists — queueing the job would
    // just move the failure to the dispatcher.
    expect(resolveChannels({
      urgency: 'reachable',
      preferences: ALL_ON,
      deliverable: new Set(['in_app', 'push', 'email'] as const),
    })).toEqual(['in_app', 'push', 'email'])
  })

  it('TC-CP-07: restrictTo caps what a caller can trigger', () => {
    expect(resolveChannels({
      urgency: 'reachable',
      preferences: ALL_ON,
      deliverable: DELIVERABLE,
      restrictTo: ['push'],
    })).toEqual(['push'])
  })
})

describe('urgencyForContactNotification', () => {
  it('TC-CP-08: a meeting proposal is reachable, because someone is waiting', () => {
    expect(urgencyForContactNotification('a2a_meeting_proposal')).toBe('reachable')
    expect(urgencyForContactNotification('calendar_invitation_received')).toBe('reachable')
  })

  it('TC-CP-09: accepted contacts stay ambient; a delegated task gets a push but no email or SMS', () => {
    expect(urgencyForContactNotification('contact_request_accepted')).toBe('ambient')
    expect(urgencyForContactNotification('a2a_skill_request')).toBe('notice')
    expect(resolveChannels({
      urgency: 'notice',
      preferences: { notify_in_app: true, notify_push: true, notify_email: true, notify_sms: true },
    })).toEqual(['in_app', 'push'])
  })

  it('TC-CP-10: owner-approved — agent scheduling updates may use SMS like proposals; contact requests are standard', () => {
    expect(urgencyForContactNotification('a2a_scheduling_update')).toBe('reachable')
    expect(urgencyForContactNotification('contact_request_received')).toBe('standard')
  })
})
