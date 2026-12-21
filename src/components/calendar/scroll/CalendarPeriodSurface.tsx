'use client'

import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import {
  DEFAULT_CALENDAR_SCROLL_DIRECTION,
  parseCalendarScrollDirection,
  type CalendarScrollDirection,
} from '@/lib/calendar/scrollDirection'
import type { CalendarPeriodView } from '@/lib/calendar/periodPaging'
import { HorizontalPeriodPager } from './HorizontalPeriodPager'

export type CalendarPeriodSurfaceProps = {
  view: CalendarPeriodView
  date: Date
  onShift: (delta: number) => void
  /** One period's content, for directions that lay periods out side by side. */
  renderPeriod: (date: Date) => ReactNode
  /** The original layout: continuous month feed, week/day paged by the arrows. */
  renderVertical: () => ReactNode
}

function VerticalSurface({ renderVertical }: CalendarPeriodSurfaceProps) {
  return <>{renderVertical()}</>
}

function HorizontalSurface({ view, date, onShift, renderPeriod }: CalendarPeriodSurfaceProps) {
  return <HorizontalPeriodPager view={view} date={date} onShift={onShift} renderPeriod={renderPeriod} />
}

/** One entry per direction. A new layout is a new entry, not a branch in the dashboard. */
const SURFACES: Record<CalendarScrollDirection, ComponentType<CalendarPeriodSurfaceProps>> = {
  vertical: VerticalSurface,
  horizontal: HorizontalSurface,
}

export function CalendarPeriodSurface({ direction, ...props }: CalendarPeriodSurfaceProps & { direction: CalendarScrollDirection }) {
  const Surface = SURFACES[direction]
  return <Surface {...props} />
}

/** The account's scroll direction, read once; vertical until it loads or if it can't. */
export function useCalendarScrollDirection(): CalendarScrollDirection {
  const [direction, setDirection] = useState<CalendarScrollDirection>(DEFAULT_CALENDAR_SCROLL_DIRECTION)
  useEffect(() => {
    let cancelled = false
    fetch('/api/settings', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body) setDirection(parseCalendarScrollDirection((body.settings ?? body).calendar_scroll_direction))
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return direction
}
