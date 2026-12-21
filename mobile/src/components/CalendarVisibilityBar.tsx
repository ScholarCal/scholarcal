import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, Eye, EyeOff, LoaderCircle } from 'lucide-react'
import {
  PERSONAL_CALENDAR_ID,
  fetchSharedCalendars,
  publishHiddenCalendarIds,
  readHiddenCalendarIds,
  toggleCalendarHidden,
  type SharedCalendar,
} from '../lib/sharedCalendars'

/**
 * The calendar picker that rises out of the tab bar.
 *
 * Choosing which calendars you are looking at is a thing you do *while* looking
 * at the calendar, so it belongs one tap from the calendar rather than several
 * taps into Settings, where it used to live. Settings keeps the same list —
 * both surfaces read and write through lib/sharedCalendars, so neither can
 * drift from the other.
 *
 * Visibility stays a local display preference (see that module's header): it is
 * never an authorization signal, and hiding a calendar here changes nothing for
 * anyone else and nothing on your other devices.
 */

type Row = {
  id: string
  name: string
  detail: string
  color: string
}

function describe(calendar: SharedCalendar): string {
  const ownership = calendar.role === 'owner' ? 'Shared by you' : `Shared with you · ${calendar.role}`
  if (calendar.calendar_type === 'work') return `Work · ${ownership}`
  if (calendar.calendar_type === 'personal') return `Personal · ${ownership}`
  return ownership
}

export function CalendarVisibilityBar({ onClose }: { onClose: () => void }) {
  const [calendars, setCalendars] = useState<SharedCalendar[] | null>(null)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => readHiddenCalendarIds())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetchSharedCalendars()
      .then((result) => { if (active) setCalendars(result) })
      // An unreachable list must still leave Personal togglable, so this
      // degrades to the sentinel row rather than blanking the bar.
      .catch(() => { if (active) { setCalendars([]); setError('Shared calendars are unavailable right now.') } })
    return () => { active = false }
  }, [])

  const toggle = useCallback((calendarId: string) => {
    setHidden((current) => {
      const next = toggleCalendarHidden(current, calendarId)
      publishHiddenCalendarIds(next)
      return next
    })
  }, [])

  const rows: Row[] = [
    { id: PERSONAL_CALENDAR_ID, name: 'Personal', detail: 'Your own events', color: '#5c7cfa' },
    ...(calendars ?? []).map((calendar) => ({
      id: calendar.id,
      name: calendar.name,
      detail: describe(calendar),
      color: calendar.color || '#5c7cfa',
    })),
  ]

  return (
    <div className="calendar-picker-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="calendar-picker" role="dialog" aria-modal="true" aria-label="Visible calendars">
        <p className="calendar-picker-title">Show on this device</p>
        {calendars === null ? (
          <p className="calendar-picker-empty"><LoaderCircle className="spin" size={15} /> Loading calendars…</p>
        ) : null}
        {rows.map((row) => {
          const visible = !hidden.has(row.id)
          return (
            <button
              type="button"
              key={row.id}
              className={`calendar-picker-row ${visible ? '' : 'is-hidden'}`}
              aria-pressed={visible}
              onClick={() => toggle(row.id)}
            >
              <span className="calendar-picker-dot" style={{ background: row.color }} aria-hidden />
              <span className="calendar-picker-main">
                <strong>{row.name}</strong>
                <small>{row.detail}</small>
              </span>
              {visible ? <Eye size={17} aria-hidden /> : <EyeOff size={17} aria-hidden />}
              <span className="sr-only">{visible ? 'Visible' : 'Hidden'}</span>
            </button>
          )
        })}
        {error ? <p className="calendar-picker-empty"><CalendarDays size={15} /> {error}</p> : null}
      </div>
    </div>
  )
}
