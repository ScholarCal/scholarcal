const WINDOWS_TO_IANA: Record<string, string> = {
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaska Standard Time': 'America/Anchorage',
  'Hawaii-Aleutian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'Newfoundland Standard Time': 'America/St_Johns',
  'UTC': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Romance Standard Time': 'Europe/Paris',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'FLE Standard Time': 'Europe/Helsinki',
  'GTB Standard Time': 'Europe/Athens',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Russia Time Zone 3': 'Europe/Moscow',
  'Arabic Standard Time': 'Asia/Riyadh',
  'Iran Standard Time': 'Asia/Tehran',
  'India Standard Time': 'Asia/Kolkata',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'SA Pacific Standard Time': 'America/Bogota',
  'Pacific SA Standard Time': 'America/Santiago',
  'Dateline Standard Time': 'Etc/GMT+12',
  'Samoa Standard Time': 'Pacific/Apia',
}

export function windowsToIana(windowsName: string): string {
  return WINDOWS_TO_IANA[windowsName] ?? windowsName
}

export function normalizeTimezone(tz: string | undefined | null): string {
  if (!tz) return 'UTC'
  if (tz === 'UTC' || tz.includes('/')) return tz
  return windowsToIana(tz)
}

export function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>()

/**
 * Constructing an Intl.DateTimeFormat costs tens of microseconds, and a recurring
 * event expansion asked for two per occurrence. One per zone is enough. A bad
 * zone name throws before anything is cached.
 */
function offsetFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = offsetFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
    offsetFormatters.set(timeZone, formatter)
  }
  return formatter
}

/**
 * Get the UTC offset string (e.g. "+05:00", "-04:00") for a given IANA
 * timezone at a specific date/time. This lets us construct a Date from
 * "2026-03-25T15:00:00-04:00" so JS interprets it as 15:00 in that zone.
 */
export function getTimezoneOffsetString(
  dateStr: string,
  timeStr: string,
  timezone: string,
): string {
  // Build a date in UTC for reference, then ask Intl what the local offset is
  const refDate = new Date(`${dateStr}T${timeStr}:00Z`)
  if (isNaN(refDate.getTime())) return '+00:00'

  // Format the date in the target timezone and in UTC, then diff
  const formatter = offsetFormatter(timezone)
  const utcFormatter = offsetFormatter('UTC')

  const localParts = formatter.formatToParts(refDate)
  const utcParts = utcFormatter.formatToParts(refDate)

  const getPart = (parts: Intl.DateTimeFormatPart[], type: string) =>
    parts.find(p => p.type === type)?.value ?? '0'

  const localDate = new Date(
    Date.UTC(
      +getPart(localParts, 'year'),
      +getPart(localParts, 'month') - 1,
      +getPart(localParts, 'day'),
      +getPart(localParts, 'hour') === 24 ? 0 : +getPart(localParts, 'hour'),
      +getPart(localParts, 'minute'),
      +getPart(localParts, 'second'),
    ),
  )
  const utcDate = new Date(
    Date.UTC(
      +getPart(utcParts, 'year'),
      +getPart(utcParts, 'month') - 1,
      +getPart(utcParts, 'day'),
      +getPart(utcParts, 'hour') === 24 ? 0 : +getPart(utcParts, 'hour'),
      +getPart(utcParts, 'minute'),
      +getPart(utcParts, 'second'),
    ),
  )

  const diffMinutes = (localDate.getTime() - utcDate.getTime()) / 60000
  const sign = diffMinutes >= 0 ? '+' : '-'
  const absMinutes = Math.abs(diffMinutes)
  const hours = Math.floor(absMinutes / 60)
  const minutes = absMinutes % 60
  return `${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** Compute timezone offset in minutes (same sign as Date.getTimezoneOffset()) from IANA timezone.
 *  e.g. "America/New_York" in winter → 300 (UTC-5), "America/Chicago" → 360 (UTC-6).
 *  Shared by the assistant route and the study_plan workflow executor, which must
 *  place blocks in the same local frame the route would have used. */
export function getTimezoneOffsetMinutes(timezone: string, at: Date = new Date()): number {
  try {
    const now = at
    // Format the current time in the target timezone and in UTC, then diff
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    })
    const parts = formatter.formatToParts(now)
    const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0)
    const localDate = new Date(Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')))
    return Math.round((now.getTime() - localDate.getTime()) / 60000)
  } catch {
    return 0 // fallback to UTC
  }
}
