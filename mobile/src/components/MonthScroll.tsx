import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** React's TouchList is array-like; the gesture helpers take plain points. */
function toPoints(touches: { length: number; [index: number]: { clientX: number; clientY: number } }) {
  return Array.from({ length: touches.length }, (_, index) => ({
    clientX: touches[index].clientX,
    clientY: touches[index].clientY,
  }))
}
import type { CalendarEvent } from '../types'
import {
  addMonths,
  buildMonthWindow,
  calculatePrependedScrollTop,
  monthKey,
  selectDominantMonth,
  shouldPrependOnPull,
} from '../../../lib/monthScroll'
import { MonthGrid } from './MonthGrid'
import {
  DEFAULT_ZOOM,
  beginPinch,
  readStoredZoom,
  storeZoom,
  zoomForPinch,
  type PinchState,
} from '../lib/pinchZoom'

type MonthScrollProps = {
  anchor: Date
  events: CalendarEvent[]
  onChooseDay: (date: Date) => void
  onVisibleMonthChange: (date: Date) => void
  onMonthsChange: (months: Date[]) => void
}

/**
 * Full-bleed vertically scrolling month calendar — the mobile port of the web
 * MonthScrollView. The top sentinel may only prepend after a real upward touch
 * gesture (requestedPastMonthsRef). The gesture handler calls prependMonths
 * only through shouldPrependOnPull (sentinel in view, after the anchor scroll);
 * calling it unconditionally reintroduces the infinite scroll-up loop.
 */
export function MonthScroll({ anchor, events, onChooseDay, onVisibleMonthChange, onMonthsChange }: MonthScrollProps) {
  // No month before the anchor. `buildMonthWindow` says as much in its own
  // comment and then defaults to it; passing 1 here put last month first in the
  // list, so any failure to scroll left the calendar sitting on it. Past months
  // still arrive through prependMonths when someone scrolls up for them.
  const [months, setMonths] = useState<Date[]>(() => buildMonthWindow(anchor, 0, 3))
  const containerRef = useRef<HTMLDivElement>(null)
  const topSentinelRef = useRef<HTMLDivElement>(null)
  const bottomSentinelRef = useRef<HTMLDivElement>(null)
  const isLoadingRef = useRef(false)
  const anchorDoneRef = useRef(false)
  const pendingAnchorRef = useRef<string | null>(null)
  const requestedPastMonthsRef = useRef(false)
  const topSentinelVisibleRef = useRef(false)
  const lastPrependAtRef = useRef(0)
  const lastTouchYRef = useRef<number | null>(null)
  const pinchRef = useRef<PinchState | null>(null)
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM)
  // The native touch listener is attached once and must not close over a stale
  // zoom, so the live value is mirrored here.
  const zoomRef = useRef<number>(DEFAULT_ZOOM)

  // Read on mount rather than in the initialiser: localStorage is unavailable
  // during the server-less prerender and throws in a locked-down web view.
  useEffect(() => {
    const stored = readStoredZoom()
    zoomRef.current = stored
    setZoom(stored)
  }, [])
  const [anchorDone, setAnchorDone] = useState(false)

  useEffect(() => { onMonthsChange(months) }, [months, onMonthsChange])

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
      const added: Date[] = []
      for (let i = 3; i >= 1; i--) added.push(addMonths(earliest, -i))
      return [...added, ...prev]
    })
    requestAnimationFrame(() => {
      const next = containerRef.current
      if (next) {
        next.scrollTop = calculatePrependedScrollTop(previousScrollTop, previousScrollHeight, next.scrollHeight)
      }
      isLoadingRef.current = false
    })
  }, [])

  // The touch listener is attached once, so it reaches prependMonths via a ref.
  const prependMonthsRef = useRef(prependMonths)
  prependMonthsRef.current = prependMonths

  const appendMonths = useCallback(() => {
    if (isLoadingRef.current) return
    isLoadingRef.current = true
    setMonths((prev) => {
      const latest = prev[prev.length - 1]
      const added: Date[] = []
      for (let i = 1; i <= 3; i++) added.push(addMonths(latest, i))
      return [...prev, ...added]
    })
    requestAnimationFrame(() => { isLoadingRef.current = false })
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === topSentinelRef.current) topSentinelVisibleRef.current = entry.isIntersecting
        if (!entry.isIntersecting) continue
        if (entry.target === topSentinelRef.current) {
          if (!anchorDoneRef.current) continue
          if (!requestedPastMonthsRef.current) continue
          prependMonths()
        } else if (entry.target === bottomSentinelRef.current) {
          appendMonths()
        }
      }
    }, { root: container, rootMargin: '200px 0px' })
    if (topSentinelRef.current) observer.observe(topSentinelRef.current)
    if (bottomSentinelRef.current) observer.observe(bottomSentinelRef.current)
    return () => observer.disconnect()
  }, [prependMonths, appendMonths])

  const monthRatiosRef = useRef<Map<string, number>>(new Map())
  const reportedMonthRef = useRef<string | null>(null)

  useEffect(() => {
    if (!containerRef.current || !anchorDone) return
    const monthElements = containerRef.current.querySelectorAll('[data-month]')
    if (monthElements.length === 0) return
    const observer = new IntersectionObserver((entries) => {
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
        const [year, month] = dominant.split('-').map(Number)
        onVisibleMonthChange(new Date(year, month - 1, 1))
      }
    }, { root: containerRef.current, threshold: [0, 0.3, 0.5, 0.7, 1] })
    monthElements.forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [months, anchorDone, onVisibleMonthChange])

  const scrollToMonth = useCallback((date: Date, behavior: ScrollBehavior) => {
    const container = containerRef.current
    if (!container) return false
    const target = container.querySelector<HTMLElement>(`[data-month="${monthKey(date)}"]`)
    if (!target) return false
    // A container with no height yet cannot scroll, and `scrollIntoView` fails
    // silently when it cannot — leaving scrollTop at 0, which is the top of the
    // window rather than the anchor. Reporting failure instead lets the retries
    // below do their job. This is why the month landed on was intermittently
    // whichever one happened to sort first.
    if (container.clientHeight === 0 || target.offsetHeight === 0) return false
    // Measured against the container rather than `scrollIntoView`, which also
    // scrolls every scrollable ancestor and has no way to say it did nothing.
    const top = target.getBoundingClientRect().top
      - container.getBoundingClientRect().top
      + container.scrollTop
    if (behavior === 'smooth') container.scrollTo({ top, behavior })
    else container.scrollTop = top
    anchorDoneRef.current = true
    setAnchorDone(true)
    pendingAnchorRef.current = null
    return true
  }, [])

  /**
   * Anchors once the container actually has a size.
   *
   * The screen is unmounted on every tab switch and mounted again on the way
   * back, so this runs constantly — and when it mounts before its stage has
   * been laid out, every attempt above fails and nothing retries. Watching for
   * the height arriving covers that, and stops as soon as the anchor lands.
   */
  useEffect(() => {
    const container = containerRef.current
    if (!container || anchorDone) return
    const observer = new ResizeObserver(() => {
      if (!anchorDoneRef.current) scrollToMonth(anchor, 'auto')
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [anchor, anchorDone, scrollToMonth])

  useLayoutEffect(() => {
    requestedPastMonthsRef.current = false
    const behavior: ScrollBehavior = anchorDoneRef.current ? 'smooth' : 'auto'
    if (scrollToMonth(anchor, behavior)) return
    const raf = requestAnimationFrame(() => {
      if (scrollToMonth(anchor, 'auto')) return
      pendingAnchorRef.current = monthKey(anchor)
      setMonths(buildMonthWindow(anchor, 0, 3))
    })
    return () => cancelAnimationFrame(raf)
  }, [anchor, scrollToMonth])

  useLayoutEffect(() => {
    const pendingKey = pendingAnchorRef.current
    if (!pendingKey) return
    const [year, month] = pendingKey.split('-').map(Number)
    scrollToMonth(new Date(year, month - 1, 1), 'auto')
  }, [months, scrollToMonth])

  /**
   * Touch move is handled natively rather than through React because a pinch
   * must be able to call `preventDefault()`.
   *
   * React attaches touch listeners passively, where `preventDefault()` does
   * nothing — so iOS ran its own page pinch alongside ours and rescaled the
   * whole web view, which nothing then put back. Safari's proprietary `gesture*`
   * events are blocked for the same reason.
   */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const onTouchMove = (event: TouchEvent) => {
      const pinched = zoomForPinch(pinchRef.current, toPoints(event.touches))
      if (pinched != null) {
        // A pinch is not a scroll: resize without also paging months.
        event.preventDefault()
        zoomRef.current = pinched
        setZoom(pinched)
        lastTouchYRef.current = null
        return
      }
      const lastY = lastTouchYRef.current
      const nextY = event.touches[0]?.clientY ?? null
      if (lastY != null && nextY != null && nextY > lastY + 8) {
        requestedPastMonthsRef.current = true
        // The sentinel may never have left view (nothing above the first
        // month), so the observer will not fire for it; ask directly.
        // prependMonths is rate-limited and clears the request, and keeps the
        // scroll position, so one pull loads one batch rather than looping.
        if (shouldPrependOnPull({
          anchorDone: anchorDoneRef.current,
          pulledDown: requestedPastMonthsRef.current,
          topSentinelVisible: topSentinelVisibleRef.current,
        })) prependMonthsRef.current()
      }
      lastTouchYRef.current = nextY
    }
    const blockNativeZoom = (event: Event) => event.preventDefault()

    container.addEventListener('touchmove', onTouchMove, { passive: false })
    container.addEventListener('gesturestart', blockNativeZoom)
    container.addEventListener('gesturechange', blockNativeZoom)
    return () => {
      container.removeEventListener('touchmove', onTouchMove)
      container.removeEventListener('gesturestart', blockNativeZoom)
      container.removeEventListener('gesturechange', blockNativeZoom)
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="month-scroll"
      // Drives cell height and type size, so pinching trades detail for
      // overview the way the web calendar's zoom does.
      style={{ '--month-zoom': zoom } as React.CSSProperties}
      onTouchStart={(event) => {
        lastTouchYRef.current = event.touches[0]?.clientY ?? null
        pinchRef.current = beginPinch(toPoints(event.touches), zoomRef.current)
      }}
      onTouchEnd={() => {
        if (pinchRef.current) {
          pinchRef.current = null
          storeZoom(zoomRef.current)
        }
      }}
      onWheel={(event) => {
        if (event.ctrlKey || event.metaKey) return
        if (event.deltaY < 0) requestedPastMonthsRef.current = true
      }}
    >
      <div ref={topSentinelRef} className="month-scroll-sentinel" />
      {months.map((monthDate) => (
        <section key={monthKey(monthDate)} data-month={monthKey(monthDate)} className="month-section">
          <h2 className="month-section-title">
            {monthDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </h2>
          <MonthGrid anchor={monthDate} events={events} onChoose={onChooseDay} zoom={zoom} />
        </section>
      ))}
      <div ref={bottomSentinelRef} className="month-scroll-sentinel" />
    </div>
  )
}
