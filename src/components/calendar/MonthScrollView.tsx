'use client'

import { useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react'
import { MonthView } from '@/components/MonthView'
import type { Event } from '@/types/event'
import type { SourceTypeFilter } from '@/lib/calendarUx'
import {
  DEFAULT_MONTH_LAYOUT_MODE,
  type MonthLayoutMode,
} from '../monthViewDensity'
import {
  buildMonthWindow,
  calculatePrependedScrollTop,
  monthKey,
  addMonths,
  selectDominantMonth,
} from '@/lib/monthScroll'

interface MonthScrollViewProps {
  currentDate: Date
  onDateClick: (date: Date) => void
  onDateDoubleClick: (date: Date) => void
  onEventClick?: (event: Event) => void
  refreshKey?: number
  sourceTypeFilter?: SourceTypeFilter
  selectedCalendarIds?: string[]
  sharedCalendarIds?: string[]
  includePersonalCalendar?: boolean
  semesterMode?: boolean
  layoutMode?: MonthLayoutMode
  zoom?: number
  expandWidthOnZoom?: boolean
  onVisibleMonthChange?: (date: Date) => void
}

export function MonthScrollView({
  currentDate,
  onDateClick,
  onDateDoubleClick,
  onEventClick,
  refreshKey = 0,
  sourceTypeFilter = 'all',
  selectedCalendarIds = [],
  sharedCalendarIds = [],
  includePersonalCalendar = true,
  semesterMode = false,
  layoutMode = DEFAULT_MONTH_LAYOUT_MODE,
  zoom = 1,
  expandWidthOnZoom = false,
  onVisibleMonthChange,
}: MonthScrollViewProps) {
  const [months, setMonths] = useState<Date[]>(() => buildMonthWindow(currentDate, 0, 2))

  const containerRef = useRef<HTMLDivElement>(null)
  const topSentinelRef = useRef<HTMLDivElement>(null)
  const bottomSentinelRef = useRef<HTMLDivElement>(null)
  const isLoadingRef = useRef(false)
  const initialAnchorCompleteRef = useRef(false)
  const pendingAnchorMonthRef = useRef<string | null>(null)
  // DO NOT simplify this gate or call prependMonths directly from wheel/touch.
  // The top sentinel is the single place that may prepend after a real upward
  // scroll request. Duplicating the trigger reintroduces the infinite scroll-up
  // loop where months keep prepending and the viewport jumps.
  const requestedPastMonthsRef = useRef(false)
  const lastPrependAtRef = useRef(0)
  const lastTouchYRef = useRef<number | null>(null)
  // State twin of initialAnchorCompleteRef: effects (header observer) need a
  // re-render trigger when the anchor commits; refs don't provide one.
  const [anchorDone, setAnchorDone] = useState(false)

  // Prepend months when scrolling up
  const prependMonths = useCallback(() => {
    if (isLoadingRef.current) return
    const now = Date.now()
    if (now - lastPrependAtRef.current < 500) return
    lastPrependAtRef.current = now
    requestedPastMonthsRef.current = false
    const container = containerRef.current
    if (!container) return
    isLoadingRef.current = true
    const previousScrollHeight = container.scrollHeight
    const previousScrollTop = container.scrollTop
    setMonths((prev) => {
      const earliest = prev[0]
      const newMonths: Date[] = []
      for (let i = 3; i >= 1; i--) {
        newMonths.push(addMonths(earliest, -i))
      }
      return [...newMonths, ...prev]
    })
    requestAnimationFrame(() => {
      const nextContainer = containerRef.current
      if (nextContainer) {
        nextContainer.scrollTop = calculatePrependedScrollTop(
          previousScrollTop,
          previousScrollHeight,
          nextContainer.scrollHeight
        )
      }
      isLoadingRef.current = false
    })
  }, [])

  // Append months when scrolling down
  const appendMonths = useCallback(() => {
    if (isLoadingRef.current) return
    isLoadingRef.current = true
    setMonths((prev) => {
      const latest = prev[prev.length - 1]
      const newMonths: Date[] = []
      for (let i = 1; i <= 3; i++) {
        newMonths.push(addMonths(latest, i))
      }
      return [...prev, ...newMonths]
    })
    requestAnimationFrame(() => {
      isLoadingRef.current = false
    })
  }, [])

  // IntersectionObserver for infinite scroll
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          if (entry.target === topSentinelRef.current) {
            if (!initialAnchorCompleteRef.current) continue
            if (!requestedPastMonthsRef.current) continue
            prependMonths()
          } else if (entry.target === bottomSentinelRef.current) {
            appendMonths()
          }
        }
      },
      { root: container, rootMargin: '200px 0px' }
    )

    if (topSentinelRef.current) observer.observe(topSentinelRef.current)
    if (bottomSentinelRef.current) observer.observe(bottomSentinelRef.current)

    return () => observer.disconnect()
  }, [prependMonths, appendMonths])

  // Track visible month for header updates — gated on anchorDone (state, so
  // the observer installs right after the initial anchor commits) and driven
  // by a live ratio map: the dominant month wins, not whichever entry fired
  // last. Ratios update on every callback, including drops to zero.
  const monthRatiosRef = useRef<Map<string, number>>(new Map())
  const reportedMonthRef = useRef<string | null>(null)

  useEffect(() => {
    if (!onVisibleMonthChange || !containerRef.current) return
    if (!anchorDone) return

    const monthElements = containerRef.current.querySelectorAll('[data-month]')
    if (monthElements.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.month
          if (!key) continue
          monthRatiosRef.current.set(key, entry.isIntersecting ? entry.intersectionRatio : 0)
        }

        const dominant = selectDominantMonth(
          Array.from(monthRatiosRef.current, ([key, ratio]) => ({ key, ratio })),
        )
        if (dominant && dominant !== reportedMonthRef.current) {
          reportedMonthRef.current = dominant
          const [y, m] = dominant.split('-').map(Number)
          onVisibleMonthChange(new Date(y, m - 1, 1))
        }
      },
      { root: containerRef.current, threshold: [0, 0.3, 0.5, 0.7, 1] }
    )

    monthElements.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [months, anchorDone, onVisibleMonthChange])

  // No scroll snapping: snap-mandatory was yanking the viewport to month
  // boundaries on ordinary scrolls ("scrolling changes the month by itself")
  // and re-aligning the initial anchor away from today's month. Free
  // scrolling matches Google Calendar / Canvas behavior.
  const scrollToMonth = useCallback((date: Date, behavior: ScrollBehavior) => {
    const container = containerRef.current
    if (!container) return false
    const key = monthKey(date)
    const target = container.querySelector<HTMLElement>(`[data-month="${key}"]`)
    if (!target) return false
    target.scrollIntoView({ behavior, block: 'start' })
    initialAnchorCompleteRef.current = true
    setAnchorDone(true)
    pendingAnchorMonthRef.current = null
    return true
  }, [])

  // Scroll to target month when currentDate changes via arrow buttons or Today.
  // Use useLayoutEffect so the scroll happens before paint, preventing a flash
  // of the wrong month.
  useLayoutEffect(() => {
    requestedPastMonthsRef.current = false
    const behavior: ScrollBehavior = initialAnchorCompleteRef.current ? 'smooth' : 'auto'
    if (scrollToMonth(currentDate, behavior)) {
      return
    }

    // DOM may not be ready on first render — retry after paint
    const raf = requestAnimationFrame(() => {
      if (scrollToMonth(currentDate, 'auto')) return
      // Still not found — rebuild the month window around currentDate
      pendingAnchorMonthRef.current = monthKey(currentDate)
      setMonths(buildMonthWindow(currentDate, 0, 2))
    })

    return () => cancelAnimationFrame(raf)
  }, [currentDate, scrollToMonth])

  useLayoutEffect(() => {
    const pendingKey = pendingAnchorMonthRef.current
    if (!pendingKey) return
    const [year, month] = pendingKey.split('-').map(Number)
    scrollToMonth(new Date(year, month - 1, 1), 'auto')
  }, [months, scrollToMonth])

  return (
    <div
      ref={containerRef}
      // No scroll-smooth here: CSS scroll-behavior applies even to
      // scrollIntoView({behavior:'auto'}), which turned the initial anchor
      // into an animation the prepend logic then raced against (the bug that
      // parked the view months away from today). Nav stays animated via the
      // explicit behavior:'smooth' passed after the anchor completes.
      className="h-full overflow-auto"
      onWheel={(event) => {
        // Ctrl/Cmd + wheel belongs to calendar zoom. Treating it as an upward
        // month-scroll gesture can arm the prepend sentinel while zooming.
        if (event.ctrlKey || event.metaKey) return
        if (event.deltaY < 0) {
          requestedPastMonthsRef.current = true
        }
      }}
      onTouchStart={(event) => {
        lastTouchYRef.current = event.touches[0]?.clientY ?? null
      }}
      onTouchMove={(event) => {
        const lastY = lastTouchYRef.current
        const nextY = event.touches[0]?.clientY ?? null
        if (lastY != null && nextY != null && nextY > lastY + 8) {
          requestedPastMonthsRef.current = true
        }
        lastTouchYRef.current = nextY
      }}
    >
      <div ref={topSentinelRef} className="h-1" />

      {months.map((monthDate) => (
        <section
          key={monthKey(monthDate)}
          data-month={monthKey(monthDate)}
          className="py-2"
        >
          <h3 className="px-2 pb-1 text-sm font-semibold text-muted-foreground">
            {monthDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
          </h3>
          <MonthView
            currentDate={monthDate}
            onDateClick={onDateClick}
            onDateDoubleClick={onDateDoubleClick}
            onEventClick={onEventClick}
            refreshKey={refreshKey}
            sourceTypeFilter={sourceTypeFilter}
            selectedCalendarIds={selectedCalendarIds}
            sharedCalendarIds={sharedCalendarIds}
            includePersonalCalendar={includePersonalCalendar}
            semesterMode={semesterMode}
            layoutMode={layoutMode}
            zoom={zoom}
            expandWidthOnZoom={expandWidthOnZoom}
          />
        </section>
      ))}

      <div ref={bottomSentinelRef} className="h-1" />
    </div>
  )
}
