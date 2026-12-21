import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { parseScheduleSourcesWithAi } from './parseScheduleSources'
import { materializeRecurringSchedule } from './materializeRecurringSchedule'
import { isScheduleRequest } from './proposal'

it.each([
  ['semester.csv', '2027-01-11', '2027-05-05', 33],
  ['quarter.ics', '2027-01-04', '2027-03-17', 22],
] as const)('detects and bounds %s across DST', async (filename, start, end, count) => {
  const text = readFileSync(new URL('./fixtures/' + filename, import.meta.url), 'utf8')
  const parsed = await parseScheduleSourcesWithAi([{ kind: 'text', filename, text }])
  expect(parsed).toMatchObject({ term_start: start, term_end: end })
  expect(parsed.events).toHaveLength(2)
  const rows = materializeRecurringSchedule({
    userId: 'owner', parsedEvents: parsed.events, startDate: start, termEnd: end,
    timezone: 'America/New_York', sourceTag: 'school', uploadBatchId: 'batch',
    destination: { sharedCalendarId: null },
  })
  expect(rows).toHaveLength(count)
  expect(rows[0].start_time).toContain('T14:00')
  expect(rows.at(-1)?.start_time.slice(0, 10)! <= end).toBe(true)
  expect(rows[0].recurrence_rule).toBe('FREQ=WEEKLY;UNTIL=' + end.replace(/-/g, ''))
})

it('routes schedule requests to review while keeping unrelated attachments in chat', () => {
  expect(isScheduleRequest('Add my classes', ['file.pdf'])).toBe(true)
  expect(isScheduleRequest('', ['timetable.pdf'])).toBe(true)
  expect(isScheduleRequest('Summarize this', ['notes.pdf'])).toBe(false)
})

it('does not reinterpret a general attachment prompt as approval to import a schedule', () => {
  expect(isScheduleRequest('Read these attachments and help me add any schedules, deadlines, or tasks they contain to my calendar.', ['notes.pdf'])).toBe(false)
})
