import { z } from 'zod'
import { batchStepWindow } from '@/lib/scheduling/batchProposalConflicts'
import type { FreeWindow } from '@/lib/scheduling/freeWindows'
import type { SchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import { fitsFreeWindow, frameForDate, parseModelTimeOptions, SpreadTimeOptionStrategy } from './timeOptions'

const timingSchema = z.object({
  kind: z.enum(['explicit', 'loose', 'missing', 'past']),
  day_part: z.enum(['morning', 'afternoon', 'evening', 'night']).optional(),
  confirmation: z.string().trim().min(2).max(500).optional(),
  duration_minutes: z.number().int().positive().max(1440).optional(),
})
export function readTiming(raw: unknown) {
  const result = timingSchema.safeParse(raw)
  return result.success ? result.data : undefined
}

// Replies that put nothing on the calendar. A stray timing tag on one must not
// turn it into "What time works for you?" (AST-076).
const UNTIMED_ACTIONS: ReadonlySet<unknown> = new Set(['answer', 'greet', 'draft_email', 'send_email'])
export function needsTiming(action: unknown): boolean {
  return !UNTIMED_ACTIONS.has(action)
}

// Profile seam. Broader availability lets the model consider a personal morning
// while working hours still rank unspecified requests.
export function searchHours(preferences: SchedulingPreferences) {
  return { ...preferences, dayStartHour: Math.min(6, preferences.dayStartHour) }
}

export function suggestedTime(intent: unknown, windows: FreeWindow[], now: Date, timezone: string,
  preferences: SchedulingPreferences, durationMinutes?: number) {
  const request = z.object({
    partial_event: z.object({ date: z.string().optional(), title: z.string().optional() }).nullish(),
    time_options: z.unknown(),
  }).safeParse(intent)
  const date = request.data?.partial_event?.date
  const options = parseModelTimeOptions(request.data?.time_options, { now, timezone, durationMinutes })
  const ranked = options.find(option => fitsFreeWindow(option, windows)
    && (!date || new Date(option.start).toLocaleDateString('en-CA', { timeZone: timezone }) === date))
  const frame = { dayOffset: null, fromHour: preferences.dayStartHour, toHour: preferences.dayEndHour, phrase: 'working hours' }
  const fallback = new SpreadTimeOptionStrategy().pick({
    windows, now, timezone, durationMinutes, count: 1, strictFrame: true,
    frame: date ? frameForDate(date, now, timezone, frame) : frame,
  })
  return { option: ranked ?? fallback.options[0], ranked, title: request.data?.partial_event?.title }
}

export function pastQuestion(intent: unknown, timezone: string, now: Date) {
  const parsed = z.object({
    action: z.string(), event: z.record(z.unknown()).optional(),
    steps: z.array(z.object({ action: z.string(), params: z.record(z.unknown()) })).optional(),
  }).safeParse(intent)
  if (!parsed.success) return null
  const { action, event, steps } = parsed.data
  const events = action === 'create' && event ? [event] : action === 'workflow'
    ? steps?.filter(step => step.action === 'create_event').map(step => step.params) ?? [] : []
  const past = events.filter(params => {
    if (params.all_day === true) return String(params.date) < now.toLocaleDateString('en-CA', { timeZone: timezone })
    const window = batchStepWindow({ id: '', action: 'create_event', params: { ...params, timezone } })
    return window && window.start < now
  })
  if (!past.length) return null
  const labels = past.map(p => [p.title, p.date, p.start_time, p.end_date, p.end_time, p.recurrence_rule].filter(Boolean).join(' '))
  return `Already in the past (${timezone}) — ${labels.join(', ')}. Should I add this schedule anyway?`
}
