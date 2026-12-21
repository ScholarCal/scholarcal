export type LocalDate = { year: number; month: number; day: number }

function dateTimeParts(value: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value)
  const number = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value)
  return {
    year: number('year'),
    month: number('month'),
    day: number('day'),
    hour: number('hour'),
    minute: number('minute'),
  }
}

export function localDateForInstant(value: Date, timeZone: string): LocalDate {
  const parts = dateTimeParts(value, timeZone)
  return { year: parts.year, month: parts.month, day: parts.day }
}

function shiftedDate(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

/**
 * Resolve an IANA-zone wall time. Repeated DST times choose the earlier instant;
 * nonexistent gap times roll forward to the first valid wall minute.
 */
export function resolveLocalWallTime({
  date,
  localTime,
  timeZone,
}: {
  date: LocalDate
  localTime: string
  timeZone: string
}): Date {
  const match = /^(\d{2}):(\d{2})$/.exec(localTime)
  if (!match) throw new Error('Local reminder time must use HH:MM')
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) throw new Error('Local reminder time is invalid')

  // Start near the desired wall time, then scan a bounded timezone-offset
  // window. This avoids host-timezone dependence and handles half-hour zones.
  const naiveUtc = Date.UTC(date.year, date.month - 1, date.day, hour, minute)
  const exact: Date[] = []
  let firstAfterGap: { instant: Date; wallMinute: number } | null = null
  const targetWallMinute = hour * 60 + minute

  for (let delta = -18 * 60; delta <= 18 * 60; delta += 1) {
    const instant = new Date(naiveUtc + delta * 60_000)
    const local = dateTimeParts(instant, timeZone)
    if (local.year !== date.year || local.month !== date.month || local.day !== date.day) continue
    const wallMinute = local.hour * 60 + local.minute
    if (wallMinute === targetWallMinute) exact.push(instant)
    if (wallMinute > targetWallMinute && (!firstAfterGap || wallMinute < firstAfterGap.wallMinute)) {
      firstAfterGap = { instant, wallMinute }
    }
  }

  if (exact.length) return exact.sort((a, b) => a.getTime() - b.getTime())[0]
  if (firstAfterGap) return firstAfterGap.instant
  throw new Error(`Could not resolve ${localTime} in ${timeZone}`)
}

export function resolveEventLocalReminder({
  eventStart,
  localTime,
  dayRelation,
  timeZone,
}: {
  eventStart: Date
  localTime: string
  dayRelation: 'event_day' | 'day_before'
  timeZone: string
}) {
  const eventDate = localDateForInstant(eventStart, timeZone)
  return resolveLocalWallTime({
    date: shiftedDate(eventDate, dayRelation === 'day_before' ? -1 : 0),
    localTime,
    timeZone,
  })
}
