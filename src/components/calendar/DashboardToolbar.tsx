'use client'

import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, PanelRightClose, PanelRightOpen, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { cn } from '@/lib/utils'
import { formatKeys, shortcutProps, type ShortcutId } from '@/lib/shortcuts/registry'
import type { CalendarPeriodView } from '@/lib/calendar/periodPaging'

const VIEWS: Array<{ id: CalendarPeriodView; label: string; shortcut: ShortcutId }> = [
  { id: 'month', label: 'Month', shortcut: 'viewMonth' },
  { id: 'week', label: 'Week', shortcut: 'viewWeek' },
  { id: 'day', label: 'Day', shortcut: 'viewDay' },
]

export type DashboardToolbarProps = {
  greetingName: string
  periodLabel: string
  onPrevious: () => void
  onNext: () => void
  view: CalendarPeriodView
  onViewChange: (view: CalendarPeriodView) => void
  needsReviewCount: number
  onOpenReview: () => void
  onOpenCalendars: () => void
  eventsSidebarOpen: boolean
  onToggleEventsSidebar: () => void
}

/**
 * The dashboard's controls, drawn inside the top app bar.
 *
 * They used to take four stacked rows (logo bar, title and greeting, period,
 * buttons) above the grid; the bar was mostly empty. Laid out as greeting on
 * the left, period centred, actions on the right, all one height and shape, so
 * it reads as a single strip rather than a row of boxes.
 *
 * Month / Week / Day stay three visible buttons: one click each, with the
 * current view always shown. They fold into one menu only on bars too narrow
 * to hold everything.
 */
export function DashboardToolbar({
  greetingName,
  periodLabel,
  onPrevious,
  onNext,
  view,
  onViewChange,
  needsReviewCount,
  onOpenReview,
  onOpenCalendars,
  eventsSidebarOpen,
  onToggleEventsSidebar,
}: DashboardToolbarProps) {
  const currentView = VIEWS.find((entry) => entry.id === view) ?? VIEWS[0]
  const sidebarLabel = eventsSidebarOpen ? 'Hide sidebar' : 'Show sidebar'

  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-3 pl-2" data-dashboard-toolbar>
      {/* Left: who and where. Truncates before anything else gives way. */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="h-8 w-px shrink-0 bg-border" aria-hidden />
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[15px] font-semibold">Your Calendar</p>
          <p className="truncate text-xs text-muted-foreground">
            Welcome back, {greetingName}! Here&apos;s your schedule.
          </p>
        </div>
      </div>

      <NotificationBell />

      {/* Centre: the period. Fixed label width so the arrows never shift. */}
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" onClick={onPrevious} {...shortcutProps('previous')} aria-label="Previous period">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="min-w-[10.5rem] text-center text-sm font-semibold tabular-nums" aria-live="polite">
          {periodLabel}
        </span>
        <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" onClick={onNext} {...shortcutProps('next')} aria-label="Next period">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Right: actions. */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
        {needsReviewCount > 0 && (
          <button
            type="button"
            onClick={onOpenReview}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-3 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-200 dark:bg-amber-900 dark:text-amber-200 dark:hover:bg-amber-800"
          >
            <AlertTriangle className="h-3 w-3" />
            {needsReviewCount} to review
          </button>
        )}

        <div data-tour="calendar-views" className="shrink-0">
          {/* Wide bars: all three views, one click each. */}
          <div role="radiogroup" aria-label="Calendar view" className="hidden h-8 items-center rounded-full border border-border p-0.5 min-[1150px]:flex">
            {VIEWS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={view === entry.id}
                onClick={() => onViewChange(entry.id)}
                {...shortcutProps(entry.shortcut)}
                className={cn(
                  'h-full rounded-full px-3 text-xs font-medium transition-colors',
                  view === entry.id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>

          {/* Narrow bars only: the same three choices behind one button. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 rounded-full px-3 text-xs min-[1150px]:hidden" aria-label={`Calendar view: ${currentView.label}`}>
                {currentView.label}
                <ChevronDown className="ml-1 h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup value={view} onValueChange={(value) => onViewChange(value as CalendarPeriodView)}>
                {VIEWS.map((entry) => (
                  <DropdownMenuRadioItem key={entry.id} value={entry.id}>
                    {entry.label}
                    <kbd className="ml-auto pl-4 text-xs text-muted-foreground">{formatKeys(entry.shortcut)}</kbd>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 rounded-full px-3 text-xs"
          onClick={onOpenCalendars}
          aria-label="Open shared calendars"
          title="Shared calendars"
        >
          <Plus className="h-3.5 w-3.5 xl:mr-1" />
          <span className="hidden xl:inline">Calendars</span>
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="h-8 shrink-0 rounded-full px-3 text-xs"
          onClick={onToggleEventsSidebar}
          data-tour="events-sidebar"
          aria-pressed={eventsSidebarOpen}
          aria-label={sidebarLabel}
          {...shortcutProps('toggleEventsPanel')}
        >
          {eventsSidebarOpen ? <PanelRightClose className="h-3.5 w-3.5 xl:mr-1" /> : <PanelRightOpen className="h-3.5 w-3.5 xl:mr-1" />}
          <span className="hidden xl:inline">{sidebarLabel}</span>
        </Button>
      </div>
    </div>
  )
}
