import type { ParsedRecurringScheduleEvent } from './parseScheduleSources'

export type ScheduleProposal = {
  id: string
  status: 'needs_confirmation'
  term_start: string | null
  term_end: string | null
  calendar_id: string
  calendar_name: string
  timezone: string
  events: ParsedRecurringScheduleEvent[]
  warnings: string[]
}

export function isScheduleRequest(message: string, names: string[]) {
  if (!names.length || names.some(name => !/\.(pdf|jpe?g|png|webp|ics|csv)$/i.test(name))) return false
  if (!message.trim()) return names.some(name => /schedule|timetable|classes|\.ics$/i.test(name))
  if (message.startsWith('Read these attachments and help me add any schedules,')) return false
  return /\b(schedule|schedules|classes|timetable|course[s]?)\b/i.test(message)
    && /\b(import|add|upload|calendar|schedule|timetable)\b/i.test(message)
    && !/\b(summarize|explain|compare|don't|without|do not)\b/i.test(message)
}
