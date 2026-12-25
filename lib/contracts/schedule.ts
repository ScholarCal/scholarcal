import { z } from 'zod'

// Scheduling is recipient metadata, outside the canonical v1 terms.
export const defaultDurationMinutes = 30
export const duration = z.number().int().min(1).max(1440)
export const schedule = z.object({
  calendar_id: z.union([z.string().uuid(), z.literal('personal')]),
  starts_at: z.string().datetime({ offset: true }),
  duration_minutes: duration.default(defaultDurationMinutes),
}).strict()

export const scheduleRequest = z.object({
  schedule: schedule.nullable(),
  revision: z.number().int().positive(),
  contract_request_id: z.string().uuid().optional(),
}).strict()

type Block = { start_time: string; end_time: string }
export type ScheduleOptions = {
  calendars: { id: string; name: string; busy: Block[] }[]
  current: { calendar_id: string; starts_at: string; duration_minutes: number } | null
  deadline_at: string | null
}

// Solve only on the selected calendar. Agent time has no personal working
// hours or buffers. Merge overlaps as we scan and allow touching boundaries.
export function nextContractSlot(
  busy: Block[],
  now: number, deadline: number, minutes = defaultDurationMinutes
) {
  const grid = 5 * 60_000
  const round = (time: number) => Math.ceil(time / grid) * grid
  const length = minutes * 60_000
  let start = round(now + 1)
  for (const event of [...busy].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))) {
    if (start + length <= Date.parse(event.start_time)) break
    start = Math.max(start, round(Date.parse(event.end_time)))
  }
  return start + length <= deadline ? new Date(start).toISOString() : null
}

export function suggestSchedule(options: ScheduleOptions, requested?: number, now = Date.now()) {
  const { calendars, current, deadline_at } = options
  const minutes = requested ?? current?.duration_minutes ?? defaultDurationMinutes
  const deadline = deadline_at ? Date.parse(deadline_at) : Infinity
  const rank = (c: ScheduleOptions['calendars'][number]) =>
    c.id === current?.calendar_id ? 0 :
    /\b(hermes|agents?|codex|claude)\b/i.test(c.name) ? 1 :
    c.id === 'personal' ? 2 : 3
  return {
    duration_minutes: minutes,
    calendars: [...calendars].sort((a, b) => rank(a) - rank(b)).map(({ id, name, busy }) => ({
      id, name,
      starts_at: current?.calendar_id === id && current.duration_minutes === minutes && Date.parse(current.starts_at) > now
        ? current.starts_at : nextContractSlot(busy, now, deadline, minutes),
    })),
  }
}
