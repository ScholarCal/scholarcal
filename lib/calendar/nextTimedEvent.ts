type TimedEvent = { start_time: string; all_day?: boolean | null; status?: string | null }

export function nextTimedEvent<T extends TimedEvent>(events: T[], now: number) {
  let upcoming: T | undefined
  let earliest = now + 24 * 3600_000
  for (const event of events) {
    const start = Date.parse(event.start_time)
    if (!event.all_day && !['cancelled', 'canceled'].includes(event.status ?? '') && start > now && start <= earliest) {
      upcoming = event
      earliest = start
    }
  }
  return upcoming
}

type AgendaEvent = TimedEvent & { end_time?: string | null }

const live = (event: TimedEvent) => !event.all_day && !['cancelled', 'canceled'].includes(event.status ?? '')

/**
 * CMP-008: the panel's at-a-glance list: timed events in progress or starting
 * before the end of the `days`-th day, soonest first. Imported duplicates (same
 * title and start, e.g. two class feeds) are shown once.
 */
export function companionAgendaList<T extends AgendaEvent & { title: string }>(events: T[], now: number, days = 4, limit = 40): T[] {
  const until = new Date(now)
  until.setHours(24 * days, 0, 0, 0)
  const seen = new Set<string>()
  const list: T[] = []
  for (const event of [...events].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))) {
    if (!live(event)) continue
    const start = Date.parse(event.start_time)
    const end = event.end_time ? Date.parse(event.end_time) : start
    if (!Number.isFinite(start) || start >= until.getTime() || Math.max(start, end) <= now) continue
    const key = event.title.toLowerCase().replace(/\s+/g, ' ').trim() + '|' + start
    if (seen.has(key)) continue
    seen.add(key)
    list.push(event)
    if (list.length >= limit) break
  }
  return list
}
