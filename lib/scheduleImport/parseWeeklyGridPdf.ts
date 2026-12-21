import { printedTerm, type Term } from './term'
import type { ParsedRecurringScheduleEvent, ScheduleSourceInput } from './parseScheduleSources'

export type WeeklyGridTextItem = {
  str: string
  x: number
  y: number
  width: number
  height: number
}

export type WeeklyGridParseResult = {
  terms?: Term[]
  matched: boolean
  events: ParsedRecurringScheduleEvent[]
  warnings: string[]
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

function normalized(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function parseClockLabel(value: string): number | null {
  const match = value.trim().toLowerCase().match(/^(1[0-2]|[1-9])(?::([0-5]\d))?\s*(am|pm)$/)
  if (!match) return null
  let hour = Number(match[1]) % 12
  if (match[3] === 'pm') hour += 12
  return hour * 60 + Number(match[2] ?? 0)
}

function formatClock(totalMinutes: number): string {
  const normalizedMinutes = ((totalMinutes % 1440) + 1440) % 1440
  const hour = Math.floor(normalizedMinutes / 60)
  const minute = normalizedMinutes % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function expandVisibleAbbreviations(value: string): string {
  return value
    .replace(/\bProgrammin\b/gi, 'Programming')
    .replace(/\bStrc\b/gi, 'Structures')
    .replace(/\bAlgrthm\b/gi, 'Algorithm')
    .replace(/\bAnlys\b/gi, 'Analysis')
    .replace(/\s+/g, ' ')
    .trim()
}

function linearMinutesAtY(anchors: Array<{ y: number; minutes: number }>, y: number): number {
  const count = anchors.length
  const meanY = anchors.reduce((sum, anchor) => sum + anchor.y, 0) / count
  const meanMinutes = anchors.reduce((sum, anchor) => sum + anchor.minutes, 0) / count
  const numerator = anchors.reduce(
    (sum, anchor) => sum + ((anchor.y - meanY) * (anchor.minutes - meanMinutes)),
    0,
  )
  const denominator = anchors.reduce((sum, anchor) => sum + ((anchor.y - meanY) ** 2), 0)
  if (denominator === 0) return meanMinutes
  return meanMinutes + ((numerator / denominator) * (y - meanY))
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle]
}

/**
 * Parse a positional weekly timetable without asking a model to reconstruct
 * geometry from flattened PDF text. This adapter owns grid interpretation;
 * the stable recurring-event materializer remains format-agnostic.
 */
export function parseWeeklyGridTextItems(items: WeeklyGridTextItem[]): WeeklyGridParseResult {
  const nonEmpty = items.filter((item) => item.str.trim().length > 0)
  const dayHeaders = nonEmpty.flatMap((item) => {
    const day = DAY_NAMES.find((candidate) => normalized(candidate) === normalized(item.str))
    return day ? [{ day, x: item.x + (item.width / 2), y: item.y }] : []
  })
  const timeAnchors = nonEmpty.flatMap((item) => {
    const minutes = parseClockLabel(item.str)
    return minutes === null ? [] : [{ minutes, y: item.y }]
  })
  const looksLikeSchedule = nonEmpty.some((item) => /\b(?:class|weekly|work)\s+schedule\b/i.test(item.str))

  if (!looksLikeSchedule || dayHeaders.length < 4 || timeAnchors.length < 3) {
    return { matched: false, events: [], warnings: [] }
  }

  const sortedDayHeaders = [...dayHeaders].sort((a, b) => a.x - b.x)
  const daySpacing = median(sortedDayHeaders.slice(1).map((header, index) => header.x - sortedDayHeaders[index].x))
  const sortedAnchorYs = [...timeAnchors].map((anchor) => anchor.y).sort((a, b) => b - a)
  const rowSpacing = median(sortedAnchorYs.slice(1).map((value, index) => Math.abs(value - sortedAnchorYs[index])))
  if (!Number.isFinite(daySpacing) || daySpacing <= 0 || !Number.isFinite(rowSpacing) || rowSpacing <= 0) {
    return { matched: false, events: [], warnings: [] }
  }

  const minimumX = sortedDayHeaders[0].x - (daySpacing / 2)
  const maximumX = sortedDayHeaders.at(-1)!.x + (daySpacing / 2)
  const minimumY = Math.min(...sortedAnchorYs) - (rowSpacing * 0.75)
  const maximumY = Math.max(...sortedAnchorYs) + (rowSpacing * 0.75)
  const headerY = median(dayHeaders.map((header) => header.y))
  const ignored = new Set([
    ...DAY_NAMES.map(normalized),
    ...timeAnchors.map((anchor) => formatClock(anchor.minutes)),
  ])

  const candidates = nonEmpty.flatMap((item) => {
    const centerX = item.x + (item.width / 2)
    if (centerX < minimumX || centerX > maximumX || item.y < minimumY || item.y > maximumY || item.y >= headerY) {
      return []
    }
    if (parseClockLabel(item.str) !== null || ignored.has(normalized(item.str))) return []

    const closestDay = sortedDayHeaders.reduce((best, header) => (
      Math.abs(header.x - centerX) < Math.abs(best.x - centerX) ? header : best
    ))
    if (Math.abs(closestDay.x - centerX) > daySpacing * 0.55) return []
    return [{ ...item, day: closestDay.day }]
  })

  const clusters: Array<{ day: typeof DAY_NAMES[number]; anchorY: number; items: typeof candidates }> = []
  const multilineThreshold = Math.max(7, rowSpacing * 0.42)
  for (const item of candidates.sort((a, b) => a.day.localeCompare(b.day) || b.y - a.y || a.x - b.x)) {
    const existing = clusters.find((cluster) => (
      cluster.day === item.day && Math.abs(cluster.anchorY - item.y) <= multilineThreshold
    ))
    if (existing) {
      existing.items.push(item)
      existing.anchorY = Math.max(existing.anchorY, item.y)
    } else {
      clusters.push({ day: item.day, anchorY: item.y, items: [item] })
    }
  }

  const events = clusters.flatMap((cluster) => {
    const title = expandVisibleAbbreviations(
      cluster.items
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((item) => item.str.trim())
        .join(' '),
    )
    if (!title) return []

    const rawMinutes = linearMinutesAtY(timeAnchors, cluster.anchorY)
    const startMinutes = Math.round(rawMinutes / 15) * 15
    const minimumMinutes = Math.min(...timeAnchors.map((anchor) => anchor.minutes)) - 15
    const maximumMinutes = Math.max(...timeAnchors.map((anchor) => anchor.minutes)) + 60
    if (startMinutes < minimumMinutes || startMinutes > maximumMinutes) return []

    return [{
      title,
      day_of_week: cluster.day,
      start_time: formatClock(startMinutes),
      end_time: formatClock(startMinutes + 60),
      location: null,
      notes: null,
    } satisfies ParsedRecurringScheduleEvent]
  })

  const uniqueEvents = Array.from(new Map(events.map((event) => [
    `${normalized(event.title)}|${event.day_of_week}|${event.start_time}|${event.end_time}`,
    event,
  ])).values())

  return {
    matched: uniqueEvents.length > 0,
    events: uniqueEvents,
    warnings: uniqueEvents.length > 0
      ? [
          'Class times were read from the document’s weekly timetable grid; each visible block spans its one-hour grid band.',
          'No location information is printed for these class blocks.',
        ]
      : [],
  }
}

export async function parseWeeklyGridPdf(source: ScheduleSourceInput): Promise<WeeklyGridParseResult> {
  if (source.kind !== 'pdf') return { matched: false, events: [], warnings: [] }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const bytes = new Uint8Array(Buffer.from(source.base64, 'base64'))
  const document = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise
  const combined: WeeklyGridParseResult = { matched: false, events: [], warnings: [] }

  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const items: WeeklyGridTextItem[] = content.items.flatMap((item) => (
        'str' in item && Array.isArray(item.transform)
          ? [{
              str: item.str,
              x: Number(item.transform[4]),
              y: Number(item.transform[5]),
              width: Number(item.width),
              height: Number(item.height),
            }]
          : []
      ))
      combined.terms ??= []
      combined.terms.push(printedTerm(items.map(item => item.str).join(' ')))
      const parsed = parseWeeklyGridTextItems(items)
      if (!parsed.matched) continue
      combined.matched = true
      combined.events.push(...parsed.events)
      combined.warnings.push(...parsed.warnings)
    }
  } finally {
    await document.destroy()
  }

  combined.events = Array.from(new Map(combined.events.map((event) => [
    `${normalized(event.title)}|${event.day_of_week}|${event.start_time}|${event.end_time}`,
    event,
  ])).values())
  combined.warnings = Array.from(new Set(combined.warnings))
  return combined
}
