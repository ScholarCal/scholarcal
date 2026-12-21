import { describe, expect, it } from 'vitest'
import {
  countUnreadInAppNotifications,
  getFreshInAppNotifications,
  getNotificationIndex,
  getNotificationSoundVariant,
  inAppNotificationHref,
  type InAppNotification,
} from './inApp'

function buildNotification(overrides: Partial<InAppNotification> = {}): InAppNotification {
  return {
    id: overrides.id ?? 'notif-1',
    title: overrides.title ?? 'Task reminder',
    body: overrides.body ?? 'Your task starts in 10 minutes.',
    status: overrides.status ?? 'sent',
    scheduled_for: overrides.scheduled_for ?? '2026-03-15T12:00:00.000Z',
    sent_at: overrides.sent_at ?? '2026-03-15T11:50:00.000Z',
    payload: overrides.payload ?? {},
  }
}

describe('notifications/inApp.ts', () => {
  it('TC-NOTIF-INAPP-01: counts unread notifications from sent items only', () => {
    const unread = countUnreadInAppNotifications([
      buildNotification({ id: 'a', status: 'sent' }),
      buildNotification({ id: 'b', status: 'read' }),
      buildNotification({ id: 'c', status: 'failed' }),
      buildNotification({ id: 'd', status: 'sent' }),
    ])

    expect(unread).toBe(2)
  })

  it('TC-NOTIF-INAPP-02: detects newly delivered sent notifications', () => {
    const previous = getNotificationIndex([
      buildNotification({ id: 'existing', status: 'sent' }),
      buildNotification({ id: 'read-backlog', status: 'read' }),
    ])

    const fresh = getFreshInAppNotifications(previous, [
      buildNotification({ id: 'existing', status: 'sent' }),
      buildNotification({ id: 'new-one', status: 'sent' }),
      buildNotification({ id: 'still-pending', status: 'pending' }),
    ])

    expect(fresh.map((notification) => notification.id)).toEqual(['new-one'])
  })

  it('TC-NOTIF-INAPP-03: marks urgent sounds from payload severity or warning text', () => {
    expect(getNotificationSoundVariant(buildNotification({ payload: { severity: 'critical' } }))).toBe('urgent')
    expect(getNotificationSoundVariant(buildNotification({ title: 'Conflict detected' }))).toBe('urgent')
    expect(getNotificationSoundVariant(buildNotification())).toBe('default')
  })
})

describe('inAppNotificationHref (STD-004)', () => {
  it('TC-STD-004-11 opens events, same-origin paths such as study nudges, and never external URLs', () => {
    expect(inAppNotificationHref({ event_id: 'e 1' })).toBe('/dashboard?event=e%201')
    expect(inAppNotificationHref({ kind: 'study_nudge', url: '/notes?study=due' })).toBe('/notes?study=due')
    expect(inAppNotificationHref({ url: 'https://evil.example/x' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '//evil.example/x' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '/\\evil.example' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '/\n/evil.example' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '/\t/evil.example' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '/\r\n/evil.example' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref({ url: '/notes?q=a b' })).toBe('/dashboard?notifications=1')
    expect(inAppNotificationHref(null)).toBe('/dashboard?notifications=1')
  })
})
