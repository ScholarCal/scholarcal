/**
 * Google's Calendar MCP tools take local wall-clock times ("2026-04-30T10:00:00")
 * plus an IANA zone, while ScholarCal stores instants. These convert between the two.
 */
function zoneParts(instant: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const out: Record<string, number> = {}
  for (const part of parts) if (part.type !== 'literal') out[part.type] = Number(part.value)
  return out
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0')

/** "2026-11-25T14:00:00Z" in America/Chicago is "2026-11-25T08:00:00". */
export function wallTimeInZone(iso: string, timeZone: string): string {
  const instant = new Date(iso)
  if (Number.isNaN(instant.getTime())) throw new Error('Invalid date for Google Calendar MCP')
  const p = zoneParts(instant, timeZone)
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`
}

/** The calendar date an instant falls on in a zone. */
export function dateInZone(iso: string, timeZone: string): string {
  return wallTimeInZone(iso, timeZone).slice(0, 10)
}

/**
 * The instant a wall-clock time in a zone names. A time skipped by a
 * daylight-saving jump resolves to the instant just after the jump.
 */
export function wallTimeToInstant(local: string, timeZone: string): string {
  const match = local.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (!match) throw new Error('Invalid local time from Google Calendar MCP')
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = match
  const wanted = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s))
  // Two passes settle the zone offset, including on the day it changes.
  let guess = wanted
  for (let pass = 0; pass < 2; pass += 1) {
    const p = zoneParts(new Date(guess), timeZone)
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
    guess += wanted - seen
  }
  return new Date(guess).toISOString()
}
