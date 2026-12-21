import { expect, it } from 'vitest'
import { prepNudgeRetry, prepStateFrom, prepUrl, releasePrepNudge } from './prepClient'
import { groupAgendaByDay } from './chatState'

const card = { front: 'Heapify cost', back: 'Linear time.', source: { ref: 'N1', type: 'note', id: 'n1', title: 'Week 9', href: '/notes/n1' } }

it('TC-CMP-PREP-08: builds the prep request and uses the cached cards when the notes are unchanged', () => {
  const url = prepUrl({ id: 'evt 1', title: 'Quiz 3', start_time: '2026-11-19T15:00:00-05:00', course_context_code: 'MAC2233', tags: ['ethan-fall-classes'] }, 'h1')
  expect(url).toBe('/api/companion/prep?event_id=evt+1&title=Quiz+3&start=2026-11-19T20%3A00%3A00.000Z&course=MAC2233&tags=ethan-fall-classes&have=h1')
  const cached = { hash: 'h1', cards: [card], day: 'x' }
  expect(prepStateFrom(200, { status: 'unchanged', hash: 'h1' }, cached).state).toEqual({ status: 'cards', cards: [card] })
  expect(prepStateFrom(200, { status: 'cards', hash: 'h2', cards: [card] }, null)).toEqual({ state: { status: 'cards', cards: [card] }, store: { hash: 'h2', cards: [card], day: '' } })
  expect(prepStateFrom(200, { status: 'no_notes', hash: null }, null).state).toEqual({ status: 'no_notes' })
  expect(prepStateFrom(403, { code: 'UPGRADE_REQUIRED' }, cached).state).toEqual({ status: 'upgrade' })
  expect(prepStateFrom(503, {}, null).state.status).toBe('error')
})

it('TC-CMP-AGENDA-02: groups the agenda into Today, Tomorrow and later days in local time', () => {
  const now = new Date(2026, 10, 19, 13, 55).getTime()
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 0).getTime()
  const groups = groupAgendaByDay([{ starts: at(20, 8) }, { starts: at(19, 16) }, { starts: at(19, 14) }, { starts: at(21, 11) }], now)
  expect(groups.map((group) => [group.label === 'Today' || group.label === 'Tomorrow' ? group.label : 'later', group.items.length]))
    .toEqual([['Today', 2], ['Tomorrow', 1], ['later', 1]])
  expect(groups[0].items[0].starts).toBe(at(19, 14))
})

it('TC-CMP-PREP-10: a failed prep nudge is released for a retry; no notes or no plan stays nudged', () => {
  expect(prepNudgeRetry({ status: 'error', message: 'x' })).toBe(true)
  expect(prepNudgeRetry({ status: 'no_notes' })).toBe(false)
  expect(prepNudgeRetry({ status: 'upgrade' })).toBe(false)
  expect(releasePrepNudge(['a|1', 'b|2', 7], 'a|1')).toEqual(['b|2'])
  expect(releasePrepNudge(null, 'a|1')).toEqual([])
})
