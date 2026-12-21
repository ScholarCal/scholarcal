export type IcalDedupEvent = {
  provider: string
  source?: string | null
  title: string
  start_time: string
  end_time: string
}

function normalizedTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Hide exact iCal twins left behind by historical or concurrent syncs. */
export function dedupeIcalSubscriptionEvents<T extends IcalDedupEvent>(events: T[]): T[] {
  const seen = new Set<string>()
  return events.filter((event) => {
    if (event.provider !== 'local' || event.source !== 'ical_subscription') return true
    const key = `${normalizedTitle(event.title)}|${event.start_time}|${event.end_time}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
