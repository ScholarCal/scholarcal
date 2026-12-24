import { z } from 'zod'

export const schedule = z.object({
  calendar_id: z.union([z.string().uuid(), z.literal('personal')]),
  starts_at: z.string().datetime({ offset: true }),
}).strict()

export const scheduleRequest = z.object({
  schedule: schedule.nullable(),
  revision: z.number().int().positive(),
  contract_request_id: z.string().uuid().optional(),
}).strict()

// v1 terms have no signed runtime estimate. Keep calendar duration separate
// from the runtime timeout and the canonical terms.
export const defaultDurationMinutes = 60

export function nextContractSlot(
  busy: { start_time: string; end_time: string }[],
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
