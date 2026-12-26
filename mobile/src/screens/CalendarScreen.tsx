import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RobotStudio } from '../../../src/components/robot/RobotStudio'
import { CalendarPlus, ChevronLeft, ChevronRight, LoaderCircle, Search } from 'lucide-react'
import type { CalendarEvent, CalendarView } from '../types'
import { apiJson } from '../lib/api'
import { loadAssignedEvent } from '../../../lib/requests/notificationInvitation'
import { filterVisibleEvents, readHiddenCalendarIds, subscribeToHiddenCalendarIds } from '../lib/sharedCalendars'
import { endOfView, startOfView, moveAnchor, viewTitle } from '../lib/dates'
import { addMonths, monthKey } from '../../../lib/monthScroll'
import { eventCoveredDayRange, eventDaysInRange, isMultiDayEvent } from '../../../lib/calendarEventDays'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import { CalendarControlPanel } from '../components/CalendarControlPanel'
import { CalendarSearchSheet } from '../components/CalendarSearchSheet'
import { EventEditor } from '../components/EventEditor'
import { syncPinnedCountdown } from '../lib/liveCountdown'
import { publishNextEvent } from '../lib/controlCenter'
import { mergeEventWindow } from '../lib/eventWindow'
import { MonthScroll } from '../components/MonthScroll'
import { useHorizontalSwipe } from '../hooks/useHorizontalSwipe'
import { OfflineBanner } from '../components/OfflineBanner'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useMobileAuth } from '../AuthContext'

/*
 * The span toggle only swaps month and week. Day has its own button, and
 * carrying it here as well was the duplication that made the controls confusing.
 */

function eventKey(event: CalendarEvent) {
  return `${event.provider}-${event.id}`
}

/** The time column for this event *on this day*. A multi-day span shows its
 *  start time on the first day and reads as all-day afterwards, rather than
 *  repeating a start time that already passed. */
function dayTimeLabel(event: CalendarEvent, day: Date) {
  if (event.all_day) return 'All day'
  const { start } = eventCoveredDayRange(event)
  const isFirstDay = start.getTime() === new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()
  if (!isFirstDay) return 'All day'
  return new Date(event.start_time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function CalendarScreen({ notifications, targetId, assignedEvent, onAskAssistant, agendaRequest }: { notifications: ReactNode; targetId?: string; assignedEvent?: boolean; onAskAssistant?: () => void; agendaRequest?: object }) {
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const cacheKey = scopedCacheKey(user?.id ?? 'anonymous', 'events')
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState(new Date())
  const [visibleMonth, setVisibleMonth] = useState(new Date())
  const [allEvents, setAllEvents] = useState<CalendarEvent[]>(() => readCache<CalendarEvent[]>(cacheKey)?.data ?? [])
  // Read on each render rather than held in state: Settings writes this
  // synchronously on another screen, and a cached copy would leave a hidden
  // calendar still drawn. Keyed on the sorted ids so the memo is stable, since
  // the Set itself is a new instance every time.
  const hiddenCalendarIds = readHiddenCalendarIds()
  const hiddenKey = [...hiddenCalendarIds].sort().join(',')
  const [, forceVisibilityRender] = useState(0)
  // The picker lives above this screen in App, so its toggles do not re-render
  // us on their own. Subscribing is what makes hiding a calendar redraw the
  // grid underneath the bar immediately.
  useEffect(() => subscribeToHiddenCalendarIds(() => forceVisibilityRender((n) => n + 1)), [])
  const events = useMemo(
    () => filterVisibleEvents(allEvents, readHiddenCalendarIds()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allEvents, hiddenKey],
  )
  const [cachedAt, setCachedAt] = useState<string | null>(() => readCache<CalendarEvent[]>(cacheKey)?.savedAt ?? null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editorEvent, setEditorEvent] = useState<CalendarEvent | null | undefined>(undefined)
  const [searchOpen, setSearchOpen] = useState(false)
  const loadedMonthsRef = useRef(new Set<string>())
  const inFlightMonthsRef = useRef(new Set<string>())

  const fetchMonth = useCallback(async (monthDate: Date) => {
    const key = monthKey(monthDate)
    if (!navigator.onLine) return
    if (loadedMonthsRef.current.has(key) || inFlightMonthsRef.current.has(key)) return
    inFlightMonthsRef.current.add(key)
    setLoading(true)
    try {
      // Fetch a week past each month edge so adjacent-month grid cells fill in.
      const start = new Date(monthDate.getFullYear(), monthDate.getMonth(), -6)
      const end = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 7)
      const result = await apiJson<{ events: CalendarEvent[] }>(
        `/api/unified/events?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
      )
      loadedMonthsRef.current.add(key)
      setError(null)
      setAllEvents((current) => {
        // The response is authoritative for its window, so deleted events
        // leave the cache (and the Control Center / countdown) here.
        const merged = mergeEventWindow(current, result.events, start, end)
        setCachedAt(writeCache(cacheKey, merged).savedAt)
        return merged
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load events.')
    } finally {
      inFlightMonthsRef.current.delete(key)
      setLoading(inFlightMonthsRef.current.size > 0)
    }
  }, [cacheKey])

  // Refresh clears the loaded-set so visible months refetch.
  const refresh = useCallback(async () => {
    loadedMonthsRef.current.clear()
    await fetchMonth(view === 'month' ? visibleMonth : anchor)
    if (view !== 'month') return
    await fetchMonth(addMonths(visibleMonth, 1))
  }, [fetchMonth, view, visibleMonth, anchor])

  const handleMonthsChange = useCallback((months: Date[]) => {
    months.forEach((month) => { void fetchMonth(month) })
  }, [fetchMonth])

  useEffect(() => {
    if (view !== 'month') void fetchMonth(new Date(anchor.getFullYear(), anchor.getMonth(), 1))
  }, [view, anchor, fetchMonth])

  useEffect(() => {
    if (!online) return
    loadedMonthsRef.current.clear()
    // Re-sync when connectivity returns; other months refetch as they scroll in.
    void fetchMonth(view === 'month' ? visibleMonth : anchor)
  }, [online]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!targetId) return
    const target = events.find((event) => event.id === targetId)
    if (target) setEditorEvent(target)
    else if (assignedEvent) {
      let active = true
      void loadAssignedEvent(apiJson, targetId).then(event => {
        if (active) setEditorEvent({ ...event, provider: 'local', is_read_only: true, status: 'confirmed',
          color: null, location: null, description: null })
      }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to open this event.') })
      return () => { active = false }
    }
  }, [targetId, assignedEvent, events])

  const chooseDay = useCallback((date: Date) => {
    setAnchor(date)
    setView('day')
  }, [])

  // From day view the toggle returns to month, which is the view people came from.
  const nextSpan: CalendarView = view === 'month' ? 'week' : 'month'
  const cycleView = () => {
    if (nextSpan === 'month') setAnchor(visibleMonth)
    setView(nextSpan)
  }
  const nextViewLabel = nextSpan

  /**
   * Jumps to today's day view.
   *
   * The old "Today" button only set the anchor, and in month view the scroller
   * seeks to a month section, never a day — so pressing it while already in
   * the current month moved almost nothing and read as broken. It also sat
   * beside a cycle button labelled "day", which made the pair look duplicated.
   * One button that lands on today, in day view, is what was actually wanted.
   */
  const goToToday = () => {
    setAnchor(new Date())
    setView('day')
  }

  // Grouped by every day an event covers, not by its start day. Filtering on
  // start_time alone hid a multi-day trip on all but its first day, and hid it
  // entirely once the view moved past that day.
  const grouped = useMemo(() => {
    if (view === 'month') return []
    const from = startOfView(anchor, view)
    const until = endOfView(anchor, view)
    const byDay = new Map<number, CalendarEvent[]>()
    events.forEach((event) => {
      eventDaysInRange(event, from, until).forEach((day) => {
        const key = day.getTime()
        byDay.set(key, [...(byDay.get(key) ?? []), event])
      })
    })
    return [...byDay.entries()]
      .sort(([a], [b]) => a - b)
      .map(([time, dayEvents]) => ({
        day: new Date(time),
        label: new Date(time).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
        events: dayEvents.sort((a, b) =>
          Number(isMultiDayEvent(b)) - Number(isMultiDayEvent(a))
          || Number(b.all_day) - Number(a.all_day)
          || new Date(a.start_time).getTime() - new Date(b.start_time).getTime()),
      }))
  }, [events, anchor, view])

  useEffect(() => { void syncPinnedCountdown(events) }, [events])
  // IOS-010: keep the Control Center "Next event" control current.
  useEffect(() => { void publishNextEvent(events) }, [events])
  // IOS-010: "Show today's agenda" lands on today's day view.
  useEffect(() => {
    if (!agendaRequest) return
    setAnchor(new Date())
    setView('day')
  }, [agendaRequest])

  // IOS-013: swipe sideways to move between months, weeks or days. In month
  // view the step is taken from the month on screen, not the stale anchor.
  const sheetOpen = editorEvent !== undefined || searchOpen
  const swipe = useHorizontalSwipe(useCallback((step: -1 | 1) => {
    // A swipe inside an open sheet belongs to the sheet, not the calendar.
    if (sheetOpen) return
    if (view === 'month') setAnchor(moveAnchor(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1), 'month', step))
    else setAnchor((current) => moveAnchor(current, view, step))
  }, [sheetOpen, view, visibleMonth]))

  const title = view === 'month'
    ? visibleMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : viewTitle(anchor, view)

  return (
    <div className="calendar-shell" {...swipe}>
      {/* Month view has no header: each month's sticky title already names the
          month and year, so a second copy above it only cost grid rows. Week and
          day views keep it — their title is the only thing naming the span, and
          the arrows are the only way to move between them. */}
      {view !== 'month' ? (
        <header className="calendar-header">
          <div><p className="eyebrow">CALENDAR</p><h1>{title}</h1></div>
          <div className="calendar-header-actions">
            <button className="icon-button" aria-label="Previous" onClick={() => setAnchor(moveAnchor(anchor, view, -1))}><ChevronLeft /></button>
            <button className="icon-button" aria-label="Next" onClick={() => setAnchor(moveAnchor(anchor, view, 1))}><ChevronRight /></button>
            {loading ? <span className="calendar-loading" aria-hidden><LoaderCircle className="spin" /></span> : null}
          </div>
        </header>
      ) : null}
      {view === 'month' && loading ? (
        <span className="calendar-loading-float" aria-hidden><LoaderCircle className="spin" /></span>
      ) : null}
      {!online ? <div className="calendar-banner"><OfflineBanner savedAt={cachedAt} /></div> : null}
      {error ? <div className="calendar-banner"><div className="notice error">{error}</div></div> : null}

      {view === 'month' ? (
        <MonthScroll
          anchor={anchor}
          events={events}
          onChooseDay={chooseDay}
          onVisibleMonthChange={setVisibleMonth}
          onMonthsChange={handleMonthsChange}
        />
      ) : (
        <div className="agenda-pane">
          <div className="agenda">
            {grouped.length === 0 && !loading ? <div className="empty-state"><CalendarPlus /><h3>No events here</h3><p>Enjoy the open space or add something new.</p></div> : null}
            {grouped.map(({ day, label, events: dayEvents }) => (
              <section key={label} className="day-group"><h2>{label}</h2>
                {dayEvents.map((event) => (
                  <button className="event-card" key={eventKey(event)} onClick={() => setEditorEvent(event)} style={{ '--event-color': event.color || '#5c7cfa' } as React.CSSProperties}>
                    <span className="event-bar" /><span className="event-time">{dayTimeLabel(event, day)}</span>
                    <span className="event-main"><strong>{event.title}</strong><small>{event.course_name || event.location || event.provider}</small></span>
                  </button>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}

      <CalendarControlPanel>
        <button className="fab-bubble primary" aria-label="Search events" onClick={() => setSearchOpen(true)}><Search /></button>
        {notifications}
        <button className="fab-bubble" onClick={goToToday} aria-label="Go to today">Day</button>
        <button className="fab-bubble" onClick={cycleView} aria-label={`Switch to ${nextViewLabel} view`}>{nextViewLabel}</button>
        <button className="fab-bubble primary" disabled={!online} onClick={() => setEditorEvent(null)} aria-label="New event"><CalendarPlus /></button>
        {/* Describing an event is the faster way to make one, so the assistant
            sits beside the manual form rather than several taps away. */}
        {onAskAssistant ? <button className="fab-bubble assistant" disabled={!online} onClick={onAskAssistant} aria-label="Open ScholarCal companion"><RobotStudio customizable={false} headOnly /></button> : null}
      </CalendarControlPanel>

      {editorEvent !== undefined ? <EventEditor event={editorEvent} online={online} onClose={() => setEditorEvent(undefined)} onChanged={refresh} /> : null}
      {searchOpen ? (
        <CalendarSearchSheet
          onClose={() => setSearchOpen(false)}
          onSelectDate={(date) => {
            setAnchor(date)
            setView('day')
            setSearchOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}
