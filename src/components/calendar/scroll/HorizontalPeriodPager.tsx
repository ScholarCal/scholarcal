'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { shiftCalendarPeriod, type CalendarPeriodView } from '@/lib/calendar/periodPaging'
import { PagerSettler } from '@/lib/calendar/pagerSettler'
import { canScrollVertically, horizontalWheelAmount } from '@/lib/calendar/horizontalWheel'

/**
 * CAL-SLIDE: the arrow buttons and mouse-wheel notches slide the strip to the
 * neighbouring page (the same motion a trackpad swipe makes) instead of jumping.
 * Only one pager is on screen at a time; it registers here while mounted.
 */
let activeSlide: ((delta: number) => void) | null = null

/** Slide the mounted pager one period; false when no pager is mounted. */
export function slideActivePager(delta: number): boolean {
  if (!activeSlide || delta === 0) return false
  activeSlide(Math.sign(delta))
  return true
}

/** Where a one-period slide lands, as a scrollLeft on the three-page strip. */
export function slideTarget(pageWidth: number, delta: number): number {
  return Math.max(0, Math.min(2, 1 + Math.sign(delta))) * pageWidth
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

export type HorizontalPeriodPagerProps = {
  view: CalendarPeriodView
  date: Date
  /** Called with -1 or +1 when a swipe comes to rest on a neighbouring period. */
  onShift: (delta: number) => void
  renderPeriod: (date: Date) => ReactNode
}

/**
 * Previous, current, and next period side by side; swipe or scroll sideways to move.
 *
 * The strip always has three pages and rests on the middle one. When a swipe
 * settles on a neighbour, the parent moves the date and the strip recentres
 * without animation. Pages are keyed by their date, so the page you swiped to
 * is the same mounted view (events already loaded, hours already scrolled)
 * once it becomes the middle, rather than a fresh one that flashes empty.
 *
 * Week and day pages keep their hour scroll in step, so the page sliding in
 * shows the same time of day as the one sliding out.
 */
export function HorizontalPeriodPager({ view, date, onShift, renderPeriod }: HorizontalPeriodPagerProps) {
  const stripRef = useRef<HTMLDivElement>(null)
  const syncingGrids = useRef(false)
  const onShiftRef = useRef(onShift)
  onShiftRef.current = onShift
  const [settler] = useState(() => new PagerSettler((outcome) => {
    if (outcome.kind === 'shift') onShiftRef.current(outcome.delta)
    if (outcome.kind === 'snap-back') {
      const strip = stripRef.current
      strip?.scrollTo({ left: strip.clientWidth, behavior: 'smooth' })
    }
  }))

  const pages = [-1, 0, 1].map((delta) => shiftCalendarPeriod(view, date, delta))

  // No "recentring" flag to ignore the resulting scroll event: resting exactly
  // on the middle page already reads as "no move". A flag cleared with
  // requestAnimationFrame stuck on in background tabs and swallowed swipes.
  const recentre = useCallback(() => {
    const strip = stripRef.current
    if (strip) strip.scrollLeft = strip.clientWidth
  }, [])

  // Every new period (and the first paint) rests on the middle page.
  useLayoutEffect(() => { recentre() }, [date, view, recentre])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const observer = new ResizeObserver(() => recentre())
    observer.observe(strip)
    return () => observer.disconnect()
  }, [recentre])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const slide = (delta: number) => {
      strip.scrollTo({ left: slideTarget(strip.clientWidth, delta), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    }
    activeSlide = slide
    return () => { if (activeSlide === slide) activeSlide = null }
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.deltaY === 0) return

      // Trackpads that send a real horizontal delta already work natively.
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return

      // Week/day hour grids and zoomed month pages remain vertically usable.
      // Once one reaches its edge, the same gesture moves to the adjacent period.
      const target = event.target instanceof Element ? event.target : null
      const inner = target?.closest<HTMLElement>('[data-time-grid], [data-page-scroll]')
      if (!event.shiftKey && inner && strip.contains(inner) && canScrollVertically(
        inner.scrollTop,
        inner.clientHeight,
        inner.scrollHeight,
        event.deltaY,
      )) return

      event.preventDefault()
      const amount = horizontalWheelAmount(event, strip.clientWidth)
      // A wheel notch is a whole period: slide to it. Trackpad pixels stay continuous.
      if (Math.abs(amount) >= strip.clientWidth) slideActivePager(amount)
      else strip.scrollLeft += amount
    }

    // React's delegated wheel listener can be passive in Chromium. Brave on
    // Linux therefore needs a local non-passive listener for wheel-to-sideways
    // translation to take effect.
    strip.addEventListener('wheel', handleWheel, { passive: false })
    return () => strip.removeEventListener('wheel', handleWheel)
  }, [])

  useEffect(() => () => settler.dispose(), [settler])

  const handleScroll = () => {
    const strip = stripRef.current
    if (!strip) return
    settler.scrolled(() => ({ scrollLeft: strip.scrollLeft, pageWidth: strip.clientWidth }))
  }

  /**
   * Keep every page scrolled to the same place vertically: the hours in week and
   * day, and how far down the month grid you are. Without this, swiping to a
   * month left you back at the top of the grid while the page you came from was
   * scrolled down.
   */
  const handleInnerScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const source = event.target as HTMLElement
    const selector = source.hasAttribute?.('data-time-grid')
      ? '[data-time-grid]'
      : source.hasAttribute?.('data-page-scroll') ? '[data-page-scroll]' : null
    if (syncingGrids.current || !selector) return
    syncingGrids.current = true
    stripRef.current?.querySelectorAll<HTMLElement>(selector).forEach((scroller) => {
      if (scroller !== source) scroller.scrollTop = source.scrollTop
    })
    window.setTimeout(() => { syncingGrids.current = false }, 0)
  }

  return (
    <div
      ref={stripRef}
      onScroll={handleScroll}
      onScrollCapture={handleInnerScroll}
      className="flex h-full w-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      data-horizontal-period-pager
      aria-roledescription="carousel"
    >
      {pages.map((pageDate, index) => (
        <div
          key={`${view}-${pageDate.toDateString()}`}
          className="h-full w-full shrink-0 snap-center snap-always overflow-hidden"
          aria-hidden={index !== 1}
          inert={index !== 1 ? true : undefined}
        >
          {renderPeriod(pageDate)}
        </div>
      ))}
    </div>
  )
}
