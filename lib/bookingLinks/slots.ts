import { buildCallSlots, type CallSlot } from '@/lib/enterprise/bookingSlots'

export type BookingAvailabilityRules = {
  dayStartHour?: number
  dayEndHour?: number
  daysAhead?: number
  leadTimeHours?: number
}

export function buildBookingSlots(input: {
  busy: Array<{ start_time: string; end_time: string; all_day?: boolean | null }>
  timezone: string
  durationMinutes: number
  takenStarts?: string[]
  rules?: BookingAvailabilityRules | null
  now?: Date
}): CallSlot[] {
  const rules = input.rules ?? {}
  return buildCallSlots(input.busy, {
    timezone: input.timezone,
    now: input.now,
    durationMinutes: input.durationMinutes,
    takenStarts: input.takenStarts,
    dayStartHour: Number.isInteger(rules.dayStartHour) ? rules.dayStartHour : 9,
    dayEndHour: Number.isInteger(rules.dayEndHour) ? rules.dayEndHour : 17,
    daysAhead: Number.isInteger(rules.daysAhead) ? rules.daysAhead : 14,
    leadTimeHours: Number.isInteger(rules.leadTimeHours) ? rules.leadTimeHours : 12,
    maxSlots: 160,
    maxPerDay: 12,
  })
}
