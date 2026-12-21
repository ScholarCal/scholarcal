import type { CalendarEvent } from '../types'
import { eventDaysInRange, isMultiDayEvent } from '../../../lib/calendarEventDays'
import {
  eventChipFontSize,
  eventChipLines,
  zoomToDensityLevel,
} from '../../../src/components/monthViewDensity'

/**
 * How many chips a cell shows before collapsing the rest into "+N".
 *
 * Zooming in buys cell height, so it should buy visible events too — otherwise
 * a taller cell shows the same three and the extra space is wasted.
 */
function chipLimitForZoom(zoom: number): number {
  if (zoom >= 1.5) return 6
  if (zoom >= 1.2) return 4
  return 3
}

export function MonthGrid({ anchor, events, onChoose, zoom = 1 }: { anchor: Date; events: CalendarEvent[]; onChoose: (date: Date) => void; zoom?: number }) {
  // Shares the web calendar's curve: type eases *down* as zoom rises so the
  // extra height is spent on characters, and titles wrap once there is room to
  // read them whole. Growing the type with the cell showed the same truncated
  // few letters in a bigger font, which is what it used to do.
  const density = zoomToDensityLevel(zoom)
  const chipFontSize = eventChipFontSize(density, true, zoom)
  const chipLines = eventChipLines(density, zoom)
  const chipLimit = chipLimitForZoom(zoom)
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const gridStart = new Date(first)
  gridStart.setDate(1 - first.getDay())
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(gridStart)
    day.setDate(gridStart.getDate() + index)
    return day
  })
  // Bucket into every day an event covers, not just its start day: a trip that
  // runs Jun 3–8 belongs on all six cells, and one that began before this grid
  // still belongs on the days of it that are visible here.
  const byDay = new Map<string, CalendarEvent[]>()
  events.forEach((event) => {
    eventDaysInRange(event, days[0], days[days.length - 1]).forEach((day) => {
      const key = day.toLocaleDateString('en-CA')
      byDay.set(key, [...(byDay.get(key) ?? []), event])
    })
  })
  // Spans first, then all-day, then by start. A multi-day event is the one a
  // reader most needs to see on a crowded cell, so it must never be the entry
  // that gets collapsed into "+N".
  byDay.forEach((list) => list.sort((a, b) =>
    Number(isMultiDayEvent(b)) - Number(isMultiDayEvent(a))
    || Number(b.all_day) - Number(a.all_day)
    || new Date(a.start_time).getTime() - new Date(b.start_time).getTime()))
  return (
    <div className="month-grid" style={{ '--chip-lines': chipLines } as React.CSSProperties}>
      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, i) => <div className="weekday" key={`${label}${i}`}>{label}</div>)}
      {days.map((day) => {
        const key = day.toLocaleDateString('en-CA')
        const today = key === new Date().toLocaleDateString('en-CA')
        const dayEvents = byDay.get(key) ?? []
        const overflow = dayEvents.length - chipLimit
        return (
          <button key={key} className={`month-day ${day.getMonth() !== anchor.getMonth() ? 'outside' : ''} ${today ? 'today' : ''}`} onClick={() => onChoose(day)}>
            <span className="month-day-number">{day.getDate()}</span>
            {dayEvents.length ? (
              <span className="month-day-events">
                {dayEvents.slice(0, chipLimit).map((event) => (
                  <small
                    className="month-event-chip"
                    key={`${event.provider}-${event.id}`}
                    style={{
                      '--event-color': event.color || '#5c7cfa',
                      fontSize: `${chipFontSize}px`,
                      WebkitLineClamp: chipLines,
                    } as React.CSSProperties}
                  >
                    {event.title}
                  </small>
                ))}
                {overflow > 0 ? <small className="month-event-more">+{overflow}</small> : null}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
