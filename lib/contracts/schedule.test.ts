import { describe, expect, it } from 'vitest'
import { getAccessibleEventForUser } from '@/lib/sharedCalendars/access'
import { nextContractSlot, scheduleRequest, suggestSchedule } from './schedule'

const t = (hhmm: string) => '2027-01-02T' + hhmm + ':00.000Z'
const now = Date.parse(t('12:01'))
const busy = [
  { start_time: t('12:10'), end_time: t('12:47') },
  { start_time: t('11:50'), end_time: t('12:15') },
  { start_time: t('13:20'), end_time: t('14:00') },
]
const personal = { id: 'personal', name: 'Personal', busy: [] }
const agent = { id: '22222222-2222-4222-8222-222222222222', name: 'Hermes', busy }
const options = { calendars: [personal, agent], current: null, deadline_at: t('14:30') }

describe('TCT-028 calendar selection', () => {
  it('prefers the agent calendar and merges overlaps, without blocking Personal', () => {
    expect(suggestSchedule(options, undefined, now)).toEqual({
      duration_minutes: 30,
      calendars: [
        { id: agent.id, name: 'Hermes', starts_at: t('12:50') },
        { id: personal.id, name: 'Personal', starts_at: t('12:05') },
      ],
    })
    expect(nextContractSlot(busy, now, Date.parse(t('13:19')))).toBeNull()
    expect(nextContractSlot(busy, now, Date.parse(t('13:20')))).toBe(t('12:50'))
  })

  it('fits the whole estimate and preserves the current selection when editing', () => {
    expect(suggestSchedule(options, 31, now).calendars[0].starts_at).toBeNull()
    const current = { calendar_id: personal.id, starts_at: t('13:30'), duration_minutes: 40 }
    const editing = suggestSchedule({ ...options, current }, undefined, now)
    expect(editing.duration_minutes).toBe(40)
    expect(editing.calendars[0]).toMatchObject({ id: personal.id, starts_at: current.starts_at })
    expect(suggestSchedule({ ...options, current }, 35, now).calendars[0].starts_at).toBe(t('12:05'))
    expect(suggestSchedule({ ...options, deadline_at: null }, 50, now).calendars[0].starts_at).toBe(t('14:00'))
  })

  it('requires unambiguous instants and bounded estimates, never an owner or task supplied by a client', () => {
    const input = { calendar_id: 'personal', starts_at: t('12:40') }
    const valid = (fields: Record<string, unknown>) => scheduleRequest.safeParse({
      revision: 2, schedule: { ...input, ...fields },
    }).success
    expect(valid({})).toBe(true)
    expect(valid({ starts_at: '2027-01-02T12:40' })).toBe(false)
    expect(valid({ user_id: agent.id })).toBe(false)
    expect(valid({ task: 'Unapproved' })).toBe(false)
    expect(valid({ duration_minutes: 0 })).toBe(false)
    expect(valid({ duration_minutes: 1441 })).toBe(false)
    expect(valid({ duration_minutes: 1.5 })).toBe(false)
  })
})

it('TCT-029 a shared calendar editor cannot move or delete another owner’s agent block', async () => {
  const event = { id: 'block', user_id: 'owner', shared_calendar_id: agent.id, contract_id: 'contract' }
  const db = {
    from(table: string) {
      const rows = table === 'shared_calendars' ? [] : [{ role: 'editor', shared_calendars: agent }]
      return {
        select() { return this }, eq() { return this }, not() { return { data: rows } },
        maybeSingle() { return { data: event } }, data: rows,
      }
    },
  }
  expect((await getAccessibleEventForUser(db, 'editor', event.id)).canWrite).toBe(false)
  expect((await getAccessibleEventForUser(db, 'owner', event.id)).canWrite).toBe(true)
  event.contract_id = ''
  expect((await getAccessibleEventForUser(db, 'editor', event.id)).canWrite).toBe(true)
})
