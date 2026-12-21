'use client'

import { fetchEventsJson, eventsFailureMessage } from '@/lib/calendar/fetchEventsWithRetry'


import { useState, useEffect, useRef } from 'react'
import type { Event } from '@/types/event'
import { useToast } from '@/components/ui/use-toast'
import { buildUnifiedEventsQuery, eventCoversDay, isMultiDayEvent, type SourceTypeFilter } from '@/lib/calendarUx'
import { computeEventPositions, clampToDay, eventBlockStackStyle, type EventPosition, type LayoutEvent } from '@/lib/calendar/eventLayout'
import { DndContext, useDraggable, useDroppable, type DragEndEvent, DragOverlay, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { computeNewTimes, type DragEventData, type DropTargetData } from '@/hooks/calendarDragUtils'
import { initialTimeGridScrollTop, preserveTimeGridCenterScrollTop } from './timeGridScroll'
import { toClientEvent, type UnifiedEventsResponse } from '@/lib/calendar/unifiedEventMapper'

type DayEvent = Event & {
  startDate: Date
  endDate: Date
  provider?: 'canvas' | 'google' | 'local' | 'microsoft'
}


type UnscheduledTask = {
  id: string
  title: string
  priority: 'low' | 'medium' | 'high'
  due_at: string | null
}


interface DayViewProps {
  currentDate: Date
  events?: Event[]
  onEventClick?: (event: Event) => void
  onTimeSlotClick: (date: Date) => void
  onEventDoubleClick?: (event: Event) => void
  refreshKey?: number
  onEventDeleted?: () => void
  sourceTypeFilter?: SourceTypeFilter
  selectedCalendarIds?: string[]
  sharedCalendarIds?: string[]
  includePersonalCalendar?: boolean
  semesterMode?: boolean
  slotHeight?: number
  disableDrag?: boolean
}

const HOURS = Array.from({ length: 24 }, (_, i) => i)
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => ({ hour: Math.floor(i / 2), minute: (i % 2) * 30 }))
const HOUR_HEIGHT = 64

function formatHour(hour: number): string {
  return `${hour.toString().padStart(2, '0')}:00`
}

function formatEventTime(d: Date): string {
  const h = d.getHours()
  const m = d.getMinutes()
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return m === 0 ? `${h12} ${ampm}` : `${h12}:${m.toString().padStart(2, '0')} ${ampm}`
}

function isToday(d: Date): boolean {
  const now = new Date()
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
}

/** Parse an all-day event timestamp by extracting the YYYY-MM-DD portion
 *  and constructing a local-midnight Date, avoiding UTC→local shift. */
function parseAllDayDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, d)
}

const PROVIDER_COLORS: Record<string, string> = {
  canvas: '#E66000',
  google: '#4285F4',
  microsoft: '#00A4EF',
  local: '#3b82f6',
}

function eventColor(event: DayEvent): string {
  if (event.color) return event.color
  return PROVIDER_COLORS[event.provider ?? 'local'] ?? '#3b82f6'
}

// ── Droppable time slot ──────────────────────────────────────────────────────

function TimeSlot({ day, hour, minute, slotHeight, onClick }: { day: Date; hour: number; minute: number; slotHeight: number; onClick: () => void }) {
  const slotId = `day-slot-${hour}-${minute}`
  const { setNodeRef, isOver } = useDroppable({
    id: slotId,
    data: { date: day, hour, minute } satisfies DropTargetData,
  })

  return (
    <div
      ref={setNodeRef}
      className={`absolute w-full cursor-pointer transition-colors ${
        isOver ? 'bg-primary/10' : 'hover:bg-accent/30'
      } ${minute === 0 ? 'border-b border-border/50' : 'border-b border-border/20'}`}
      style={{ top: `${(hour * 60 + minute) / 60 * slotHeight}px`, height: `${slotHeight / 2}px` }}
      onClick={onClick}
    />
  )
}

// ── Draggable event block ────────────────────────────────────────────────────

function DraggableEventBlock({
  event,
  pos,
  onEventClick,
  draggable,
}: {
  event: DayEvent
  pos: EventPosition
  onEventClick: (ev: Event) => void
  draggable: boolean
}) {
  const color = eventColor(event)
  const isTaskBlock = event.kind === 'task_block'
  const isNegotiating = (event as any).status === 'negotiating'
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `event-${event.id}`,
    disabled: !draggable || Boolean(event.is_read_only) || isNegotiating,
    data: {
      eventId: event.id,
      startTime: event.start_time,
      endTime: event.end_time,
    } satisfies DragEventData,
  })

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={`absolute rounded-lg px-2 py-1 overflow-hidden border border-white/30 shadow-sm transition-all duration-150 hover:shadow-md ${
        draggable && !isNegotiating ? 'cursor-grab' : 'cursor-default opacity-90'
      } ${isDragging ? 'opacity-40 ring-2 ring-primary' : ''}`}
      style={{
        top: `${pos.top}px`,
        height: `${pos.height}px`,
        left: `calc(${pos.left * 100}% + 2px)`,
        width: `calc(${pos.width * 100}% - 4px)`,
        // Cascaded blocks stack by start time over an opaque fill (calendar overlap cascade).
        ...eventBlockStackStyle(pos, isNegotiating ? `${color}15` : isTaskBlock ? `${color}2a` : `${color}38`),
        borderLeft: `3px ${isNegotiating || isTaskBlock ? 'dashed' : 'solid'} ${color}`,
        opacity: isNegotiating ? 0.55 : undefined,
      }}
      onClick={(e) => {
        e.stopPropagation()
        onEventClick(event)
      }}
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <div className="text-xs font-medium truncate leading-tight text-foreground flex-1">
          {isNegotiating ? `\u23F3 ${event.title}` : isTaskBlock ? `Task: ${event.title}` : event.title}
        </div>
        {(event as any).creator_initials && (
          <span 
            className="h-3.5 w-3.5 rounded-full bg-foreground/15 text-[8px] font-bold flex items-center justify-center border border-foreground/20 shrink-0 text-foreground"
            title={(event as any).creator_name ?? 'Shared Event'}
          >
            {(event as any).creator_initials}
          </span>
        )}
      </div>
      {pos.height > 36 && (
        <div className="text-[10px] text-muted-foreground truncate">
          {formatEventTime(event.startDate)} – {formatEventTime(event.endDate)}
        </div>
      )}
      {pos.height > 54 && event.location && (
        <div className="text-[10px] text-muted-foreground truncate mt-0.5">
          {event.location}
        </div>
      )}
    </div>
  )
}

function DraggableTaskChip({ task, draggable }: { task: UnscheduledTask; draggable: boolean }) {
  const now = new Date()
  const end = new Date(now.getTime() + 30 * 60 * 1000)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `task-${task.id}`,
    disabled: !draggable,
    data: {
      taskId: task.id,
      dragKind: 'task',
      startTime: now.toISOString(),
      endTime: end.toISOString(),
    } satisfies DragEventData,
  })

  return (
    <button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      type="button"
      className={`text-left rounded-md border px-2 py-1 text-xs bg-teal-50 border-teal-200 text-teal-900 hover:bg-teal-100 ${isDragging ? 'opacity-50' : ''}`}
      title={task.due_at ? `Due ${new Date(task.due_at).toLocaleString()}` : 'No due date'}
    >
      <div className="font-medium truncate">{task.title}</div>
      <div className="text-[10px] text-teal-700">{task.priority}</div>
    </button>
  )
}

// ── Main DayView ─────────────────────────────────────────────────────────────

export function DayView({
  currentDate,
  onEventClick,
  onTimeSlotClick,
  refreshKey = 0,
  onEventDeleted,
  sourceTypeFilter = 'all',
  selectedCalendarIds = [],
  sharedCalendarIds = [],
  includePersonalCalendar = true,
  semesterMode = false,
  slotHeight = HOUR_HEIGHT,
  disableDrag = false,
}: DayViewProps) {
  const [events, setEvents] = useState<DayEvent[]>([])
  const [tasks, setTasks] = useState<UnscheduledTask[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [nowMinutes, setNowMinutes] = useState<number>(new Date().getHours() * 60 + new Date().getMinutes())
  const { toast } = useToast()
  const gridRef = useRef<HTMLDivElement>(null)
  const previousSlotHeightRef = useRef<number | null>(null)
  const [activeDragId, setActiveDragId] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  )

  useEffect(() => {
    const fetchEvents = async () => {
      setIsLoading(true)
      try {
        const dayStart = new Date(currentDate)
        dayStart.setHours(0, 0, 0, 0)
        const dayEnd = new Date(currentDate)
        dayEnd.setHours(23, 59, 59, 999)

        const params = buildUnifiedEventsQuery({
          start: dayStart.toISOString(),
          end: dayEnd.toISOString(),
          source: 'all',
          sourceType: sourceTypeFilter,
          calendarIds: selectedCalendarIds,
          sharedCalendarIds,
          includePersonal: includePersonalCalendar,
          semesterMode,
          includeWorkload: semesterMode,
        })

        const data = await fetchEventsJson<UnifiedEventsResponse>(`/api/unified/events?${params.toString()}`)
        const transformed: DayEvent[] = (data.events ?? []).map((event) => {
          const base = toClientEvent(event)
          const allDay = base.all_day ?? false
          return {
            ...base,
            kind: base.kind ?? 'event',
            task_id: base.task_id ?? null,
            startDate: allDay ? parseAllDayDate(event.start_time) : new Date(event.start_time),
            endDate: allDay ? parseAllDayDate(event.end_time) : new Date(event.end_time),
          }
        })
        setEvents(transformed)
      } catch (error) {
        console.error('Error fetching events:', error)
        toast({ title: 'Could not load events', description: eventsFailureMessage(error), variant: 'destructive' })
      } finally {
        setIsLoading(false)
      }
    }
    fetchEvents()
  }, [currentDate, refreshKey, sourceTypeFilter, selectedCalendarIds.join(','), sharedCalendarIds.join(','), includePersonalCalendar, semesterMode])

  useEffect(() => {
    const fetchTasks = async () => {
      try {
        const res = await fetch('/api/tasks?status=inbox,ready&limit=20', { credentials: 'include' })
        if (!res.ok) throw new Error('Failed to fetch tasks')
        const data = await res.json()
        setTasks((data.tasks ?? []) as UnscheduledTask[])
      } catch {
        setTasks([])
      }
    }
    fetchTasks()
  }, [refreshKey])

  useEffect(() => {
    const tick = () => {
      const now = new Date()
      setNowMinutes(now.getHours() * 60 + now.getMinutes())
    }
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return

    const previousSlotHeight = previousSlotHeightRef.current
    if (previousSlotHeight == null) {
      const now = new Date()
      grid.scrollTop = initialTimeGridScrollTop(now.getHours() * 60 + now.getMinutes(), slotHeight)
    } else if (previousSlotHeight !== slotHeight) {
      grid.scrollTop = preserveTimeGridCenterScrollTop(
        grid.scrollTop,
        grid.clientHeight,
        previousSlotHeight,
        slotHeight,
      )
    }

    previousSlotHeightRef.current = slotHeight
  }, [slotHeight])

  // All-day and multi-day events (trips, conferences) occupy no clock position
  // and would otherwise fill the entire day column; render them in a compact
  // strip above the grid instead, leaving the timed grid to timed events.
  const isBannerEvent = (ev: DayEvent): boolean => (ev.all_day ?? false) || isMultiDayEvent(ev)
  const bannerEvents = events.filter((ev) => isBannerEvent(ev) && eventCoversDay(ev, currentDate))
  const timedEvents = events.filter((ev) => !isBannerEvent(ev))
  const layoutEvents: LayoutEvent[] = timedEvents.map((ev) => {
    const { clampedStart, clampedEnd } = clampToDay(ev.startDate, ev.endDate, currentDate)
    return { id: ev.id, start: clampedStart, end: clampedEnd, allDay: Boolean(ev.all_day) }
  })
  const positions = computeEventPositions(layoutEvents, slotHeight)
  const eventsById = new Map(timedEvents.map((e) => [e.id, e]))

  const todayShowing = isToday(currentDate)
  const nowTop = (nowMinutes / 60) * slotHeight

  const handleDragEnd = async (dragEvent: DragEndEvent) => {
    setActiveDragId(null)
    const { active, over } = dragEvent
    if (!over) return

    const dragData = active.data.current as DragEventData | undefined
    const dropData = over.data.current as DropTargetData | undefined
    if (!dragData || !dropData) return

    const dropStart = new Date(dropData.date)
    dropStart.setHours(dropData.hour, dropData.minute, 0, 0)

    if (dragData.dragKind === 'task' && dragData.taskId) {
      const dropEnd = new Date(dropStart.getTime() + 30 * 60 * 1000)
      try {
        const res = await fetch(`/api/tasks/${dragData.taskId}/schedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            start_time: dropStart.toISOString(),
            end_time: dropEnd.toISOString(),
            tentative: true,
            idempotency_key: crypto.randomUUID(),
          }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.error ?? 'Failed to schedule task')
        }
        setTasks((prev) => prev.filter((t) => t.id !== dragData.taskId))
        toast({ title: 'Task scheduled', description: 'Tentative block added to calendar.' })
        onEventDeleted?.()
      } catch (err) {
        toast({ title: 'Error', description: err instanceof Error ? err.message : 'Could not schedule task.', variant: 'destructive' })
      }
      return
    }

    if (!dragData.eventId) return

    const { newStart, newEnd } = computeNewTimes(
      dragData.startTime,
      dragData.endTime,
      dropData.date,
      dropData.hour,
      dropData.minute,
    )

    setEvents((prev) =>
      prev.map((ev) => {
        if (ev.id !== dragData.eventId) return ev
        const s = new Date(newStart)
        const e = new Date(newEnd)
        return { ...ev, start_time: newStart, end_time: newEnd, startDate: s, endDate: e }
      })
    )

    try {
      const res = await fetch('/api/events', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id: dragData.eventId, start_time: newStart, end_time: newEnd }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to move event')
      }
      toast({ title: 'Event moved', description: 'Event rescheduled.' })
      onEventDeleted?.()
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Could not move event.', variant: 'destructive' })
      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== dragData.eventId) return ev
          const s = new Date(dragData.startTime)
          const e = new Date(dragData.endTime)
          return { ...ev, start_time: dragData.startTime, end_time: dragData.endTime, startDate: s, endDate: e }
        })
      )
    }
  }

  const activeEvent = activeDragId ? eventsById.get(activeDragId.replace('event-', '')) : null
  const activeSensors = disableDrag ? [] : sensors

  return (
    <DndContext
      sensors={activeSensors}
      onDragStart={(e) => setActiveDragId(e.active.id as string)}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveDragId(null)}
    >
      {/* Fills the space the page gives it. The old fixed `calc(100vh - 280px)`
          assumed four header rows above the grid; once the controls moved into
          the app bar it left ~200px of dead space under the day columns. The
          min-height keeps it usable if an ancestor has no definite height. */}
      <div className="bg-white dark:bg-background rounded-lg shadow overflow-x-auto overflow-y-hidden flex h-full min-h-[24rem] flex-col" style={{ touchAction: 'pan-x pan-y' }}>
        {/* Header */}
        <div className="grid grid-cols-[64px_1fr] border-b border-border shrink-0">
          <div className="border-r border-border" />
          <div className="text-center py-2">
            <div className="text-xs font-medium text-muted-foreground">
              {currentDate.toLocaleDateString(undefined, { weekday: 'long' })}
            </div>
            <div
              className={`text-lg font-semibold leading-tight ${
                todayShowing ? 'bg-primary text-primary-foreground rounded-full w-8 h-8 flex items-center justify-center mx-auto' : ''
              }`}
            >
              {currentDate.getDate()}
            </div>
          </div>
        </div>

        {bannerEvents.length > 0 && (
          <div className="grid grid-cols-[64px_1fr] border-b border-border shrink-0">
            <div className="border-r border-border flex items-center justify-end pr-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground">
              all-day
            </div>
            <div className="flex flex-col gap-1 px-2 py-1">
              {bannerEvents.map((ev) => {
                const color = ev.color || '#3b82f6'
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onEventClick?.(ev)}
                    className="truncate rounded-md px-2 py-1 text-left text-xs leading-tight hover:opacity-85"
                    style={{ backgroundColor: `${color}30`, borderLeft: `3px solid ${color}` }}
                  >
                    {ev.title}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {tasks.length > 0 && (
          <div className="border-b border-border px-2 py-2 bg-muted/20">
            <div className="text-[11px] font-semibold text-muted-foreground mb-1">Task Lane</div>
            <div className="grid grid-cols-2 gap-1 max-h-20 overflow-auto">
              {tasks.map((task) => (
                <DraggableTaskChip key={task.id} task={task} draggable={!disableDrag} />
              ))}
            </div>
          </div>
        )}

        {/* Scrollable grid */}
        <div ref={gridRef} className="overflow-y-auto flex-1" style={{ minWidth: 0 }} data-time-grid>
          <div className="grid grid-cols-[64px_1fr] relative" style={{ height: `${24 * slotHeight}px` }}>
            {/* Time gutter */}
            <div className="border-r border-border relative">
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  className="absolute right-2 text-xs text-muted-foreground"
                  style={{ top: `${hour * slotHeight}px`, lineHeight: '1' }}
                >
                  {formatHour(hour)}
                </div>
              ))}
            </div>

            {/* Day column */}
            <div className="relative">
              {/* Drop target time slots */}
              {HALF_HOURS.map(({ hour, minute }) => (
                <TimeSlot
                  key={`${hour}-${minute}`}
                  day={currentDate}
                  hour={hour}
                  minute={minute}
                  slotHeight={slotHeight}
                  onClick={() => {
                    const d = new Date(currentDate)
                    d.setHours(hour, minute, 0, 0)
                    onTimeSlotClick(d)
                  }}
                />
              ))}

              {/* Now indicator */}
              {todayShowing && (
                <div className="absolute left-0 right-0 z-20 pointer-events-none" style={{ top: `${nowTop}px` }}>
                  <div className="flex items-center">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-500 -ml-1" />
                    <div className="flex-1 h-0.5 bg-red-500" />
                  </div>
                </div>
              )}

              {/* Draggable event blocks */}
              {positions.map((pos) => {
                const ev = eventsById.get(pos.id)
                if (!ev) return null
                return (
                  <DraggableEventBlock
                    key={pos.id}
                    event={ev}
                    pos={pos}
                    onEventClick={onEventClick ?? (() => {})}
                    draggable={!disableDrag}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>

      <DragOverlay>
        {activeEvent && (
          <div
            className="rounded-md px-2 py-1 shadow-lg opacity-80 pointer-events-none"
            style={{
              backgroundColor: `${eventColor(activeEvent)}40`,
              borderLeft: `3px solid ${eventColor(activeEvent)}`,
              width: 160,
            }}
          >
            <div className="text-xs font-medium truncate" style={{ color: eventColor(activeEvent) }}>
              {activeEvent.title}
            </div>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
