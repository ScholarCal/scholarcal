function parseNumber(value: string, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid cron number: ${value}`)
  }
  return n
}

function parseCronPart(part: string, min: number, max: number): Set<number> {
  const out = new Set<number>()
  const chunks = part.split(',').map((v) => v.trim()).filter(Boolean)

  for (const chunk of chunks) {
    if (chunk === '*') {
      for (let i = min; i <= max; i++) out.add(i)
      continue
    }

    if (chunk.startsWith('*/')) {
      const step = parseNumber(chunk.slice(2), 1, max)
      for (let i = min; i <= max; i += step) out.add(i)
      continue
    }

    if (chunk.includes('-')) {
      const [a, b] = chunk.split('-', 2)
      const start = parseNumber(a, min, max)
      const end = parseNumber(b, min, max)
      if (end < start) throw new Error(`Invalid cron range: ${chunk}`)
      for (let i = start; i <= end; i++) out.add(i)
      continue
    }

    out.add(parseNumber(chunk, min, max))
  }

  return out
}

function zonedDateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(date)

  const map: Record<string, string> = {}
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value
  }

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  }

  return {
    minute: Number(map.minute),
    hour: Number(map.hour),
    day: Number(map.day),
    month: Number(map.month),
    weekday: weekdayMap[map.weekday] ?? 0,
  }
}

export function cronMatchesNow(cronExpr: string, now = new Date(), timeZone = 'UTC'): boolean {
  const fields = cronExpr.trim().split(/\s+/)
  if (fields.length !== 5) return false

  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields

  const mins = parseCronPart(minute, 0, 59)
  const hours = parseCronPart(hour, 0, 23)
  const days = parseCronPart(dayOfMonth, 1, 31)
  const months = parseCronPart(month, 1, 12)
  const weekdays = parseCronPart(dayOfWeek, 0, 7)

  // Cron allows 7 == Sunday
  if (weekdays.has(7)) {
    weekdays.add(0)
    weekdays.delete(7)
  }

  const z = zonedDateParts(now, timeZone)

  return mins.has(z.minute)
    && hours.has(z.hour)
    && days.has(z.day)
    && months.has(z.month)
    && weekdays.has(z.weekday)
}

export function scheduleBucketKey(date = new Date()): string {
  const rounded = new Date(date)
  rounded.setSeconds(0, 0)
  return rounded.toISOString().slice(0, 16)
}
