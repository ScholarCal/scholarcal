import { describe, expect, it } from 'vitest'
import {
  APPLE_REFERENCE_EPOCH_S,
  LIVE_ACTIVITY_MAX_OFFSET_MINUTES,
  appleDate,
  liveActivityDedupeKey,
  liveActivityEndPayload,
  liveActivityEventFrom,
  liveActivityHeaders,
  liveActivityStartPayload,
  liveActivityUpdatePayload,
} from './liveActivity'

const now = Date.UTC(2026, 10, 20, 14, 45)
const starts = Date.UTC(2026, 10, 20, 15, 0)
const event = { eventId: 'evt-1', title: '📚 COP3410C Lecture', starts }

describe('Live Activity countdown banner (NTF-017)', () => {
  it('TC-NTF017-01: start, update and end payloads match ActivityKit and NextEventAttributes', () => {
    // Swift Dates in content-state are seconds since 2001-01-01; APNs fields are Unix seconds.
    expect(appleDate(APPLE_REFERENCE_EPOCH_S * 1000)).toBe(0)
    const state = { title: '📚 COP3410C Lecture', starts: starts / 1000 - APPLE_REFERENCE_EPOCH_S, pinnedAt: now / 1000 - APPLE_REFERENCE_EPOCH_S }
    expect(liveActivityStartPayload(event, { title: '📚 COP3410C Lecture', body: 'starts in 15 minutes' }, now)).toEqual({ aps: {
      timestamp: now / 1000, event: 'start', 'content-state': state,
      'attributes-type': 'NextEventAttributes', attributes: { eventID: 'evt-1' },
      alert: { title: '📚 COP3410C Lecture', body: 'starts in 15 minutes' }, 'stale-date': starts / 1000,
    } })
    expect(liveActivityUpdatePayload(event, now)).toEqual({ aps: { timestamp: now / 1000, event: 'update', 'content-state': state, 'stale-date': starts / 1000 } })
    const end = liveActivityEndPayload(event, starts)
    expect(end.aps.event).toBe('end')
    expect(end.aps['dismissal-date']).toBe(starts / 1000 + 60)
    expect(liveActivityHeaders('com.scholarcal.app')).toEqual({
      'apns-push-type': 'liveactivity', 'apns-topic': 'com.scholarcal.app.push-type.liveactivity', 'apns-priority': '10', 'content-type': 'application/json',
    })
  })

  it('TC-NTF017-02: only upcoming timed relative reminders up to 4 h start a banner, unless the user turned it off', () => {
    const payload = { kind: 'event_reminder', event_id: 'evt-1', title: 'Lecture', all_day: false, start_time: new Date(starts).toISOString(), offset_minutes: 15 }
    expect(liveActivityEventFrom(payload, now, true)).toEqual({ eventId: 'evt-1', title: 'Lecture', starts })
    expect(liveActivityEventFrom(payload, now, null)).not.toBeNull()
    expect(liveActivityEventFrom(payload, now, false)).toBeNull()
    expect(liveActivityEventFrom({ ...payload, all_day: true }, now, true)).toBeNull()
    expect(liveActivityEventFrom({ ...payload, offset_minutes: undefined, local_time: '20:00' }, now, true)).toBeNull()
    expect(liveActivityEventFrom({ ...payload, offset_minutes: LIVE_ACTIVITY_MAX_OFFSET_MINUTES + 1 }, now, true)).toBeNull()
    expect(liveActivityEventFrom({ ...payload, kind: 'task_reminder' }, now, true)).toBeNull()
    expect(liveActivityEventFrom(payload, starts + 1, true)).toBeNull()
    // Two imports of the same class share one banner.
    expect(liveActivityDedupeKey('COP3410C  Lecture!', starts + 20_000)).toBe(liveActivityDedupeKey('cop3410c lecture', starts))
  })
})
