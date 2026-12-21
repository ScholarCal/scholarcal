export type ICalEventInput = {
  id: string
  title: string
  description?: string | null
  location?: string | null
  start_time: string
  end_time: string
  status?: string | null
  created_at?: string | null
  updated_at?: string | null
  all_day?: boolean | null
  url?: string | null
  rrule?: string | null
}

export function toICalDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

export function toICalDateOnly(iso: string): string {
  const date = new Date(iso)
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}${m}${d}`
}

export function escapeICalText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

export function foldLine(line: string): string {
  const result: string[] = []
  let remaining = line
  while (remaining.length > 75) {
    result.push(remaining.slice(0, 75))
    remaining = ' ' + remaining.slice(75)
  }
  result.push(remaining)
  return result.join('\r\n')
}

function normalizeHttpsUrl(value: string | null | undefined): string | null {
  const candidate = value?.trim()
  if (!candidate) return null
  try {
    const url = new URL(candidate)
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null
    return url.href
  } catch {
    return null
  }
}

function statusToICalStatus(status: string | null | undefined): string | null {
  if (!status) return null
  if (status === 'confirmed' || status === 'scheduled' || status === 'completed') return 'CONFIRMED'
  if (status === 'tentative' || status === 'proposed') return 'TENTATIVE'
  return null
}

function buildEventLines(event: ICalEventInput): string[] {
  const lines: string[] = ['BEGIN:VEVENT', foldLine(`UID:${event.id}@scholarcal`)]

  if (event.all_day) {
    const start = toICalDateOnly(event.start_time)
    const end = toICalDateOnly(event.end_time)
    lines.push(`DTSTART;VALUE=DATE:${start}`)
    lines.push(`DTEND;VALUE=DATE:${end}`)
  } else {
    lines.push(`DTSTART:${toICalDate(event.start_time)}`)
    lines.push(`DTEND:${toICalDate(event.end_time)}`)
  }

  lines.push(foldLine(`SUMMARY:${escapeICalText(event.title)}`))

  if (event.description) {
    lines.push(foldLine(`DESCRIPTION:${escapeICalText(event.description)}`))
  }

  if (event.location) {
    lines.push(foldLine(`LOCATION:${escapeICalText(event.location)}`))
  }

  if (event.rrule) {
    lines.push(foldLine(`RRULE:${event.rrule}`))
  }

  const status = statusToICalStatus(event.status)
  if (status) {
    lines.push(`STATUS:${status}`)
  }

  if (event.created_at) {
    lines.push(`DTSTAMP:${toICalDate(event.created_at)}`)
  }

  if (event.updated_at) {
    lines.push(`LAST-MODIFIED:${toICalDate(event.updated_at)}`)
  }

  const url = normalizeHttpsUrl(event.url)
  if (url) {
    lines.push(foldLine(`URL:${escapeICalText(url)}`))
  }

  lines.push('END:VEVENT')
  return lines
}

export function buildICalFeed(events: ICalEventInput[]): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ScholarCal//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:ScholarCal',
  ]

  for (const event of events) {
    lines.push(...buildEventLines(event))
  }

  lines.push('END:VCALENDAR')
  return lines.join('\r\n') + '\r\n'
}

export function buildSingleEventICal(event: ICalEventInput): string {
  return buildICalFeed([event])
}
