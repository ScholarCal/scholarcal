import { describe, expect, it } from 'vitest'
import { computeChannelReadiness, deliverableChannels } from './channelReadiness'

const VERIFIED_SMS = {
  notify_sms: true,
  phone_number: '+16507194643',
  phone_verified_at: '2026-08-01T00:00:00Z',
  sms_opt_out_at: null,
}

function readiness(overrides: Partial<Parameters<typeof computeChannelReadiness>[0]> = {}) {
  const result = computeChannelReadiness({
    settings: { notify_in_app: true, notify_push: true, notify_email: true, ...VERIFIED_SMS },
    pushSubscriptions: [{ channel: 'web_push', enabled: true }],
    emailProviderConnected: true,
    ...overrides,
  })
  return Object.fromEntries(result.map((entry) => [entry.channel, entry]))
}

describe('computeChannelReadiness', () => {
  it('TC-CRD-01: everything configured is deliverable with nothing missing', () => {
    const state = readiness()
    for (const channel of ['in_app', 'push', 'email', 'sms']) {
      expect(state[channel].deliverable).toBe(true)
      expect(state[channel].missing).toBeNull()
    }
  })

  it('TC-CRD-02: push enabled with no registered device is not deliverable', () => {
    // The exact silent failure: the toggle is on, nothing ever arrives.
    const state = readiness({ pushSubscriptions: [] })
    expect(state.push.enabled).toBe(true)
    expect(state.push.deliverable).toBe(false)
    expect(state.push.missing).toContain('No device is registered')
  })

  it('TC-CRD-03: a disabled subscription row does not count as a device', () => {
    const state = readiness({ pushSubscriptions: [{ channel: 'web_push', enabled: false }] })
    expect(state.push.deliverable).toBe(false)
  })

  it('TC-CRD-04: email needs a connected mailbox, not just the toggle', () => {
    const state = readiness({ emailProviderConnected: false })
    expect(state.email.enabled).toBe(true)
    expect(state.email.deliverable).toBe(false)
    expect(state.email.missing).toContain('Settings → Integrations')
  })

  it('TC-CRD-05: an unverified phone blocks SMS and says so', () => {
    const state = readiness({
      settings: { notify_sms: true, phone_number: '+16507194643', phone_verified_at: null },
    })
    expect(state.sms.deliverable).toBe(false)
    expect(state.sms.missing).toContain('not been verified')
  })

  it('TC-CRD-06: an opted-out number blocks SMS', () => {
    const state = readiness({
      settings: { ...VERIFIED_SMS, sms_opt_out_at: '2026-08-02T00:00:00Z' },
    })
    expect(state.sms.deliverable).toBe(false)
    expect(state.sms.missing).toContain('STOP')
  })

  it('TC-CRD-07: the SMS toggle being off is not reported as a missing prerequisite', () => {
    // Otherwise the hint tells the user to flip the switch they are looking at.
    const state = readiness({ settings: { ...VERIFIED_SMS, notify_sms: false } })
    expect(state.sms.enabled).toBe(false)
    expect(state.sms.missing).toBeNull()
  })

  it('TC-CRD-08: server-side gaps are reported as server problems, not user ones', () => {
    const state = readiness({
      pushSubscriptions: [],
      serverConfig: { webPushConfigured: false, smsConfigured: false },
    })
    expect(state.push.missing).toContain('not configured on the server')
    expect(state.sms.missing).toContain('not configured on the server')
  })

  it('TC-CRD-09: in-app is always deliverable', () => {
    const state = computeChannelReadiness({
      settings: null, pushSubscriptions: [], emailProviderConnected: false,
    })
    const inApp = state.find((entry) => entry.channel === 'in_app')!
    expect(inApp.deliverable).toBe(true)
    expect(inApp.missing).toBeNull()
  })

  it('TC-CRD-10: deliverableChannels filters to what would actually arrive', () => {
    const state = computeChannelReadiness({
      settings: { notify_push: true },
      pushSubscriptions: [],
      emailProviderConnected: false,
    })
    expect(deliverableChannels(state)).toEqual(['in_app'])
  })

  it('TC-CRD-11: the master switch makes every channel non-deliverable', () => {
    const state = readiness({
      settings: { notify_in_app: false, notify_push: true, notify_email: true, ...VERIFIED_SMS },
    })
    for (const channel of ['in_app', 'push', 'email', 'sms']) {
      expect(state[channel].deliverable).toBe(false)
    }
  })
})
