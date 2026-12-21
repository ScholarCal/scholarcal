import { zoneClock } from './solver'
import type { BusySpan } from './freeWindows'

const day = 86400000
const iso = (ms: number) => new Date(ms).toISOString()

// Probe both sides of a DST transition. Never silently shift a skipped clock.
export function wallInstant(date: string, time: string, timezone: string) {
  const zone = zoneClock(timezone)
  const wall = Date.parse(date + 'T' + time + ':00Z')
  const matches = [wall - day, wall, wall + day].map(t => wall - zone.offset(t))
    .filter(t => zone.local(t).slice(0, 16) === date + 'T' + time)
  if (!matches.length) throw new Error('That local time does not exist. Please choose another time.')
  // During fall-back the first occurrence is the default.
  return Math.min(...matches)
}

export function bookingWindow(dates: string[], timezone: string, exactTime?: string, now = Date.now(), night = false) {
  const today = zoneClock(timezone).local(now).slice(0, 10)
  const first = dates[0] ?? today
  const last = dates.at(-1) ?? (exactTime ? today : iso(Date.parse(today) + 6 * day).slice(0, 10))
  const tomorrow = iso(Date.parse(last) + day).slice(0, 10)
  const start = Math.max(now, wallInstant(first, night ? '21:00' : '00:00', timezone))
  const exactDate = night && exactTime && exactTime < '03:00'
    ? iso(Date.parse(first) + day).slice(0, 10) : first
  const end = wallInstant(tomorrow, night ? '03:00' : '00:00', timezone)
  if (end - start > 366 * day) throw new Error('Booking range too large')
  return { start: iso(start), end: iso(end), exactStart: exactTime ? iso(wallInstant(exactDate, exactTime, timezone)) : undefined }
}

// An exact request is a hard constraint in every solver mode. Rank by distance
// only on conflict, keeping starts within the same local day and day part.
export function exactCandidates(exactStart: string, timezone: string, duration: number, events: BusySpan[], now = Date.now(), night = false) {
  const target = Date.parse(exactStart)
  const zone = zoneClock(timezone)
  const part = (t: number) => {
    const local = zone.local(t)
    const hour = Number(local.slice(11, 13))
    if (night) {
      if (hour < 3) return iso(Date.parse(local.slice(0, 10)) - day).slice(0, 10)
      return hour >= 21 ? local.slice(0, 10) : null
    }
    return local.slice(0, 10) + '/' + [6, 12, 17, 21, 24].find(h => hour < h)
  }
  if (target < now) return []
  const requested = part(target)
  if (!requested) return []
  const close = night ? wallInstant(iso(Date.parse(requested) + day).slice(0, 10), '03:00', timezone) : Infinity
  if (target + duration * 60000 > close) return []
  const slots: Array<{ start: string; end: string }> = []
  for (let i = 0; i <= 28 && slots.length < 3; i++) {
    for (const delta of i ? [-i, i] : [0]) {
      const start = target + delta * 900000
      const end = start + duration * 60000
      if (start < now || end > close || part(start) !== requested) continue
      if (events.some(e => Date.parse(e.start_time) < end && Date.parse(e.end_time) > start)) continue
      slots.push({ start: iso(start), end: iso(end) })
      if (!i || slots.length === 3) return slots
    }
  }
  return slots
}
