'use client';import { fetchEventsJson, eventsFailureMessage } from '@/lib/calendar/fetchEventsWithRetry'


import { useState, useEffect, useMemo } from 'react';
import type { Event } from '@/types/event';
import { useToast } from '@/components/ui/use-toast';
import { buildUnifiedEventsQuery, groupEventsByDay, localDayKey, type SourceTypeFilter } from '@/lib/calendarUx';
import {
  DEFAULT_MONTH_LAYOUT_MODE,
  DENSITY_TOKENS,
  computeMaxVisibleEvents,
  eventChipTypography,
  getMonthPresentation,
  type MonthLayoutMode,
} from './monthViewDensity';
import { toClientEvents, type UnifiedEventsResponse } from '@/lib/calendar/unifiedEventMapper';

const NO_EVENTS: Event[] = []

interface DayCell {
  date: Date;
  isCurrentMonth: boolean;
  isToday: boolean;
  events: Event[];
}

interface MonthViewProps {
  currentDate: Date;
  onDateClick: (date: Date) => void;
  onDateDoubleClick: (date: Date) => void;
  onEventClick?: (event: Event) => void;
  refreshKey?: number;
  sourceTypeFilter?: SourceTypeFilter;
  selectedCalendarIds?: string[];
  sharedCalendarIds?: string[];
  includePersonalCalendar?: boolean;
  semesterMode?: boolean;
  layoutMode?: MonthLayoutMode;
  zoom?: number;
  expandWidthOnZoom?: boolean;
}

export function MonthView({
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
}: MonthViewProps) {
  const [events, setEvents] = useState<Event[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();

  // Get all days in the current month view
  const getDaysInMonth = (): DayCell[] => {
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const days: DayCell[] = [];

    // Add padding days from previous month
    for (let i = 0; i < firstDay.getDay(); i++) {
      const date = new Date(year, month, -i);
      days.unshift({
        date,
        isCurrentMonth: false,
        isToday: isSameDay(date, new Date()),
        events: []
      });
    }

    // Add days of current month
    for (let i = 1; i <= lastDay.getDate(); i++) {
      const date = new Date(year, month, i);
      days.push({
        date,
        isCurrentMonth: true,
        isToday: isSameDay(date, new Date()),
        events: []
      });
    }

    // Add padding days from next month
    const remainingDays = 42 - days.length; // 6 rows × 7 days = 42
    for (let i = 1; i <= remainingDays; i++) {
      const date = new Date(year, month + 1, i);
      days.push({
        date,
        isCurrentMonth: false,
        isToday: isSameDay(date, new Date()),
        events: []
      });
    }

    return days;
  };

  const isSameDay = (date1: Date, date2: Date) => {
    if (Number.isNaN(date1.getTime()) || Number.isNaN(date2.getTime())) return false;
    return (
      date1.getFullYear() === date2.getFullYear() &&
      date1.getMonth() === date2.getMonth() &&
      date1.getDate() === date2.getDate()
    );
  };

  // Fetch events for the current month
  useEffect(() => {
    let cancelled = false;

    const fetchEvents = async () => {
      setIsLoading(true);
      try {
        const year = currentDate.getFullYear();
        const month = currentDate.getMonth();
        // Pad query range by 1 day each side to handle timezone edge cases
        // (e.g. UTC midnight events near month boundaries). Client-side isSameDay
        // still limits what renders per cell.
        const firstDay = new Date(year, month, 0); // day before month start
        const lastDay = new Date(year, month + 1, 1, 23, 59, 59, 999); // day after month end

        const params = buildUnifiedEventsQuery({
          start: firstDay.toISOString(),
          end: lastDay.toISOString(),
          source: 'all',
          sourceType: sourceTypeFilter,
          calendarIds: selectedCalendarIds,
          sharedCalendarIds,
          includePersonal: includePersonalCalendar,
          semesterMode,
          includeWorkload: semesterMode,
        })

        const data = await fetchEventsJson<UnifiedEventsResponse>(`/api/unified/events?${params.toString()}`);
        if (cancelled) return;
        // This mapping used to be written out here, and it silently omitted
        // `location` — so an event opened from the month grid reached the edit
        // modal with the field blank.
        const mapped = toClientEvents(data.events);
        if (!cancelled) setEvents(mapped);
      } catch (error) {
        if (cancelled) return;
        console.error('Error fetching events:', error);
        toast({
          title: 'Could not load events',
          description: eventsFailureMessage(error),
          variant: 'destructive'
        });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchEvents();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDate, refreshKey, sourceTypeFilter, selectedCalendarIds.join(','), sharedCalendarIds.join(','), includePersonalCalendar, semesterMode]);

  const days = getDaysInMonth();
  // Zoom in → roomier, more legible chips (title wraps to 2 lines); zoom out
  // → denser. Layout mode independently selects generous or compact tokens.
  const presentation = getMonthPresentation(layoutMode, zoom, expandWidthOnZoom)
  const {
    density: denseLevel,
    gridMinWidth,
    isCompact: compact,
    tokenFamily,
    wrapEventTitles,
  } = presentation
  const tokens = DENSITY_TOKENS[tokenFamily][denseLevel]
  // Cells grow with their content (Canvas-style) so every event is visible;
  // the density-derived count only floors the cap for very small cells, and a
  // hard ceiling keeps pathological days (20+ events) from dwarfing the row.
  const maxVisibleEvents = useMemo(
    () => Math.max(computeMaxVisibleEvents(tokens), compact ? 6 : 10),
    [tokens, compact],
  )
  // Bucketed once per fetch. Each cell then reads its own list instead of
  // re-testing every event on every render; with several months mounted and
  // the dashboard re-rendering on each scroll tick, that was the hot loop.
  const eventsByDay = useMemo(() => groupEventsByDay(events), [events])
  // Zooming in shrinks the type and adds title lines, so the whole title
  // becomes readable instead of a bigger "S…".
  const chip = eventChipTypography(tokens, denseLevel, compact, zoom)

  return (
    <div
      className="grid grid-cols-7 gap-px bg-muted"
      style={{ minWidth: gridMinWidth }}
    >
      {/* Weekday headers */}
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
        <div
          key={day}
          className={`bg-background text-center font-medium ${compact ? 'p-1 text-[10px]' : denseLevel === 'dense-max' ? 'p-1 text-[10px]' : denseLevel === 'dense' ? 'p-1.5 text-xs' : 'p-2 text-sm'}`}
        >
          {compact ? day[0] : day}
        </div>
      ))}

      {/* Calendar days */}
      {days.map((day) => {
        const dayEvents = eventsByDay.get(localDayKey(day.date)) ?? NO_EVENTS
        return (
          <div
            key={day.date.toISOString()}
            className={`p-1.5 flex flex-col items-start justify-start hover:bg-accent cursor-pointer transition-colors duration-150 ${
              !day.isCurrentMonth ? 'bg-muted text-muted-foreground' : 'bg-background'
            } ${day.isToday ? 'ring-2 ring-primary ring-inset' : ''}`}
            style={{ minHeight: tokens.cellHeight }}
            onClick={() => onDateClick(day.date)}
            onDoubleClick={() => onDateDoubleClick(day.date)}
          >
            <span
              className={`${compact ? 'text-sm' : denseLevel === 'dense-max' ? 'text-xs' : 'text-sm'} font-medium leading-tight`}
              style={{ height: tokens.dateHeaderHeight }}
            >
              {day.date.getDate()}
            </span>
            <div className="w-full flex-1" style={{ gap: tokens.chipGap, display: 'flex', flexDirection: 'column' }}>
              {dayEvents.slice(0, maxVisibleEvents).map((event) => {
                const color = event.color || '#3b82f6'
                return (
                  <div
                    key={event.id}
                    role="button"
                    tabIndex={0}
                    className={`rounded-md cursor-pointer hover:opacity-85 transition-opacity duration-150 leading-tight shrink-0 ${wrapEventTitles ? 'whitespace-normal break-words' : 'truncate'}`}
                    style={{
                      height: chip.chipHeight,
                      fontSize: chip.fontSize,
                      ...(wrapEventTitles
                        ? { display: '-webkit-box', WebkitBoxOrient: 'vertical' as const, WebkitLineClamp: chip.lines, overflow: 'hidden' }
                        : {}),
                      paddingLeft: denseLevel === 'dense-max' ? 4 : 6,
                      paddingRight: denseLevel === 'dense-max' ? 4 : 6,
                      paddingTop: denseLevel === 'roomy' ? 3 : 1,
                      paddingBottom: denseLevel === 'roomy' ? 3 : 1,
                      backgroundColor: `${color}30`,
                      borderLeft: `3px solid ${color}`,
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      onEventClick?.(event)
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.stopPropagation()
                        onEventClick?.(event)
                      }
                    }}
                  >
                    {event.title}
                  </div>
                )
              })}
              {dayEvents.length > maxVisibleEvents && (
                <div className="text-[10px] text-muted-foreground px-1 leading-tight">
                  +{dayEvents.length - maxVisibleEvents} more
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  );
} 
