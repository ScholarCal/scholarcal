import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildReminderEntry } from './reminderEntry'

/**
 * Regression cover for a reminder that silently fired on the wrong day.
 *
 * The assistant created an all-day task ("Cancel Larven subscription", Jul 31)
 * and correctly honoured the user's "5pm" as a local-time reminder. The picker
 * then offered itself anyway — its guard only looked at `reminder_minutes` and
 * missed `reminder_local_times` — and writing a 15-minute offset replaced the
 * 5pm entry. Because an all-day event starts at local midnight, that offset
 * resolved to 11:45pm the *previous* night.
 */

describe('reminder picker entry shape', () => {
  it('uses a relative offset for timed events', () => {
    expect(
      buildReminderEntry({ allDay: false, minutes: 15, timeMinutes: 540, dayRelation: 'event_day' }),
    ).toEqual({ offset_minutes: 15 })
  })

  it('never emits an offset for an all-day event, which would count from midnight', () => {
    const entry = buildReminderEntry({
      allDay: true,
      minutes: 15,
      timeMinutes: 17 * 60,
      dayRelation: 'event_day',
    })
    expect(entry).toEqual({ local_time: '17:00', day_relation: 'event_day' })
    expect(entry).not.toHaveProperty('offset_minutes')
  })

  it('pads local times to HH:MM and carries the day relation', () => {
    expect(
      buildReminderEntry({ allDay: true, minutes: 5, timeMinutes: 8 * 60 + 30, dayRelation: 'day_before' }),
    ).toEqual({ local_time: '08:30', day_relation: 'day_before' })
  })
})

describe('AIChat reminder picker guard', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/components/chat/AIChat.tsx'), 'utf8')

  it('treats a local-time reminder as an existing reminder, not just an offset', () => {
    const guard = source.slice(
      source.indexOf('const alreadyHasReminder'),
      source.indexOf('if (confirmedEventId && !alreadyHasReminder)'),
    )
    expect(guard).toContain('reminder_minutes')
    expect(guard).toContain('reminder_local_times')
  })

  it('tells the card whether the event is all-day', () => {
    expect(source).toContain('allDay: normalized.all_day === true')
  })
})
