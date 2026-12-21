import { expect, it } from 'vitest'
import { countdownFor, readPinnedCountdown, reconcilePinnedCountdown } from './pinnedCountdown'

const now = Date.UTC(2026, 10, 19, 13)
const meeting = { id: 'm1', provider: 'google', title: 'Advising', start_time: '2026-11-19T19:00:00Z', status: 'confirmed', all_day: false }

it('TC-NTF014-01: a pinned countdown follows its rescheduled event and ends when it is cancelled', () => {
  const pinned = countdownFor(meeting)
  expect(pinned).toEqual({ id: 'google:m1', title: '🗓️ Advising', starts: Date.parse('2026-11-19T19:00:00Z'), assignment: false })
  expect(reconcilePinnedCountdown(pinned, [meeting], now)).toBeNull()
  // Moved from 2 PM to 3 PM (EST) in the editor.
  const moved = { ...meeting, start_time: '2026-11-19T20:00:00Z' }
  expect(reconcilePinnedCountdown(pinned, [moved], now)).toEqual({ action: 'update', pin: { ...pinned, starts: Date.parse(moved.start_time) } })
  expect(reconcilePinnedCountdown(pinned, [{ ...meeting, title: 'Advising (room 4)' }], now))
    .toMatchObject({ action: 'update', pin: { title: '🗓️ Advising (room 4)' } })
  expect(reconcilePinnedCountdown(pinned, [{ ...meeting, status: 'cancelled' }], now)).toEqual({ action: 'end' })
  expect(reconcilePinnedCountdown(pinned, [{ ...meeting, start_time: '2026-11-19T12:00:00Z' }], now)).toEqual({ action: 'end' })
  // Outside the loaded range: left alone. Already started: forgotten.
  expect(reconcilePinnedCountdown(pinned, [], now)).toBeNull()
  expect(reconcilePinnedCountdown(pinned, [moved], pinned.starts + 1)).toEqual({ action: 'forget' })
  expect(reconcilePinnedCountdown(null, [moved], now)).toBeNull()
  expect(readPinnedCountdown({ getItem: () => JSON.stringify(pinned) })).toEqual(pinned)
  expect(readPinnedCountdown({ getItem: () => '{bad' })).toBeNull()
})

it('TC-IOS015-01: a pin carries the end time and place for the expanded Dynamic Island, and follows their changes', () => {
  const lecture = { ...meeting, end_time: '2026-11-19T19:50:00Z', location: '  Room   204 ' }
  const pinned = countdownFor(lecture)
  expect(pinned).toMatchObject({ ends: Date.parse('2026-11-19T19:50:00Z'), place: 'Room 204' })
  expect(readPinnedCountdown({ getItem: () => JSON.stringify(pinned) })).toEqual(pinned)
  expect(reconcilePinnedCountdown(pinned, [lecture], now)).toBeNull()
  expect(reconcilePinnedCountdown(pinned, [{ ...lecture, location: 'Room 5' }], now)).toMatchObject({ action: 'update', pin: { place: 'Room 5' } })
  // No end, an end before the start, or a blank place: the fields are left out.
  expect(countdownFor({ ...meeting, end_time: '2026-11-19T18:00:00Z', location: ' ' })).toEqual(countdownFor(meeting))
})
