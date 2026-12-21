import { describe, expect, it } from 'vitest'
import { publicEvent, shareToken, copyId } from './eventShare'

const event = {
  id: 'event', title: 'Planning', location: 'Room A', description: 'private',
  user_id: 'owner', attendees: ['hidden'], all_day: false,
  start_time: '2026-12-16T17:00:00Z', end_time: '2026-12-16T18:00:00Z',
  conference_link: 'javascript:alert(1)',
}

describe('EVT-013 event links', () => {
  it('projects only public data, even when source rows contain private metadata', () => {
    expect(publicEvent(event, false)).toEqual({
      id: 'event', title: 'Planning', location: 'Room A', description: null, all_day: false,
      start_time: event.start_time, end_time: event.end_time, conference_link: null,
    })
    expect(publicEvent({ ...event, conference_link: 'https://meet.google.com/abc' }, true))
      .toMatchObject({ description: 'private', conference_link: 'https://meet.google.com/abc' })
  })
  it('generates independent 256-bit links and stable per-recipient copy IDs', () => {
    const token = shareToken()
    expect(token).toMatch(/^[a-f0-9]{64}$/)
    expect(shareToken()).not.toBe(token)
    expect(copyId('a','b')).toBe(copyId('a','b'))
    expect(copyId('a','b')).not.toBe(copyId('a','c'))
  })
})
