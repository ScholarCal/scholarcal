import { expect, it } from 'vitest'
import { companionAgendaList, nextTimedEvent } from './nextTimedEvent'
it('TC-CMP-AGENDA-03: lists in-progress and upcoming timed events for today and the next days, once each', () => {
  const now = new Date(2026, 10, 19, 13, 55).getTime()
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString()
  const event = (id: string, title: string, start: string, end: string, extra: object = {}) => ({ id, title, start_time: start, end_time: end, status: 'scheduled', all_day: false, ...extra })
  const list = companionAgendaList([
    event('lab', 'COP 3035C LA Lab - Section 22', at(19, 10), at(19, 11, 50)),
    event('dsa', 'Data Structures & Algorithms Analysis Python', at(19, 14), at(19, 15, 50)),
    event('ids1', 'Intro Data Science Analytics', at(19, 16), at(19, 18, 50)),
    event('ids2', 'Intro Data Science Analytics', at(19, 16), at(19, 18, 50)),
    event('hw', 'HW 3.2 [MAC2233 022 18509]', at(20, 7), at(20, 8), { all_day: true }),
    event('night', 'Biz: Night build', at(19, 23, 30), at(20, 1)),
    event('far', 'Next week', at(25, 9), at(25, 10)),
  ], now)
  expect(list.map((item) => item.id)).toEqual(['dsa', 'ids1', 'night'])
})

it('chooses the earliest live timed event for the native countdown', () => {
  const now = Date.UTC(2026, 10, 19, 15)
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
  const soon = { start_time: at(20) }
  expect(nextTimedEvent([
    { start_time: at(30) },
    { start_time: at(10), all_day: true },
    { start_time: at(15), status: 'canceled' },
    soon,
  ], now)).toBe(soon)
})
