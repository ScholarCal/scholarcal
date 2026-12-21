import { describe, expect, it } from 'vitest'
import {
  REMINDER_NOTIFICATION_CHANNELS,
  reminderChannelRegistry,
} from './reminderChannels'

const ALL_READY = {
  notify_in_app: true,
  notify_push: true,
  notify_email: true,
  notify_sms: true,
  phone_number: '+16507194643',
  phone_verified_at: '2026-08-03T12:00:00.000Z',
  sms_opt_out_at: null,
}

describe('reminder channel strategies', () => {
  it('exposes one concrete object for every notification channel', () => {
    expect(REMINDER_NOTIFICATION_CHANNELS.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'in_app', label: 'In-app' },
      { id: 'push', label: 'Push notification' },
      { id: 'email', label: 'Email' },
      { id: 'sms', label: 'Text message' },
    ])
  })

  it('fans a default reminder out to every enabled channel object', () => {
    expect(reminderChannelRegistry.resolve(undefined, ALL_READY)).toEqual([
      'in_app', 'push', 'email', 'sms',
    ])
  })

  it('keeps an explicit reminder on its requested channel', () => {
    expect(reminderChannelRegistry.resolve('email', ALL_READY)).toEqual(['email'])
  })

  it('the SMS object enforces verification and opt-out independently of the toggle', () => {
    expect(reminderChannelRegistry.resolve('sms', {
      ...ALL_READY,
      phone_verified_at: null,
    })).toEqual([])
    expect(reminderChannelRegistry.resolve('sms', {
      ...ALL_READY,
      sms_opt_out_at: '2026-08-03T13:00:00.000Z',
    })).toEqual([])
  })
})
