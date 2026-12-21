'use client'

import { fetchEventsJson, eventsFailureMessage } from '@/lib/calendar/fetchEventsWithRetry'


import { useState, useEffect, useRef, useId, useMemo } from 'react'
import type { Event } from '@/types/event'
import { useToast } from '@/components/ui/use-toast'
import { buildUnifiedEventsQuery, eventCoversDay, type SourceTypeFilter } from '@/lib/calendarUx'
import { computeEventPositions, clampToDay, eventBlockStackStyle, type EventPosition, type LayoutEvent } from '@/lib/calendar/eventLayout'
import { DndContext, useDraggable, useDroppable, type DragEndEvent, DragOverlay, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { computeNewTimes, type DragEventData, type DropTargetData } from '@/hooks/calendarDragUtils'
import { initialTimeGridScrollTop, preserveTimeGridCenterScrollTop } from './timeGridScroll'
import { toClientEvent, type UnifiedEventsResponse } from '@/lib/calendar/unifiedEventMapper'

type WeekEvent = Event & {
  startDate: Date
  endDate: Date
  provider?: 'canvas' | 'google' | 'local' | 'microsoft'
  all_day?: boolean
}


type UnscheduledTask = {
  id: string
  title: string
  priority: 'low' | 'medium' | 'high'
  due_at: string | null
}


interface WeekViewProps {
  currentDate: Date
  onEventClick: (event: Event) => void
  onTimeSlotClick: (date: Date) => void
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

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function isToday(d: Date): boolean {
  return isSameDay(d, new Date())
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

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isBannerEvent(ev: WeekEvent): boolean {
  if (ev.all_day) return true
  return ev.endDate.getTime() - ev.startDate.getTime() > 24 * 60 * 60 * 1000
}

function eventColor(event: WeekEvent): string {
  if (event.color) return event.color
  return PROVIDER_COLORS[event.provider ?? 'local'] ?? '#3b82f6'
}

// ── Droppable time slot ──────────────────────────────────────────────────────

function TimeSlot({ day, hour, minute, slotHeight, onClick }: { day: Date; hour: number; minute: number; slotHeight: number; onClick: () => void }) {
  const slotId = `slot-${day.toISOString()}-${hour}-${minute}`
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
  event: WeekEvent
  pos: EventPosition
  onEventClick: (ev: Event) => void
  draggable: boolean
}) {
  const color = eventColor(event)
  const isTaskBlock = event.kind === 'task_block'
  const isNegotiating = (event as any).status === 'negotiating'
  const isMovable = (event.provider === 'local' || isTaskBlock) && isUuid(event.id) && !event.is_read_only && !isNegotiating
  const canDrag = draggable && isMovable
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `event-${event.id}`,
    disabled: !canDrag,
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
      className={`absolute rounded-lg px-1.5 py-1 overflow-hidden border border-white/30 shadow-sm transition-all duration-150 hover:shadow-md ${
        canDrag ? 'cursor-grab' : 'cursor-default opacity-90'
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

// ── Main WeekView ────────────────────────────────────────────────────────────

export function WeekView({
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
}: WeekViewProps) {
  const [weekDays, setWeekDays] = useState<Date[]>([])
  const [events, setEvents] = useState<WeekEvent[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [tasks, setTasks] = useState<UnscheduledTask[]>([])
  const [nowMinutes, setNowMinutes] = useState<number>(new Date().getHours() * 60 + new Date().getMinutes())
  const { toast } = useToast()
  const gridRef = useRef<HTMLDivElement>(null)
  const previousSlotHeightRef = useRef<number | null>(null)
  const [activeDragId, setActiveDragId] = useState<string | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  )

  useEffect(() => {
    const startOfWeek = new Date(currentDate)
    startOfWeek.setDate(currentDate.getDate() - currentDate.getDay())
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(startOfWeek)
      d.setDate(startOfWeek.getDate() + i)
      return d
    })
    setWeekDays(days)
  }, [currentDate])

  useEffect(() => {
    const fetchEvents = async () => {
      setIsLoading(true)
      try {
        const startOfWeek = new Date(currentDate)
        startOfWeek.setDate(currentDate.getDate() - currentDate.getDay())
        startOfWeek.setHours(0, 0, 0, 0)
        const endOfWeek = new Date(startOfWeek)
        endOfWeek.setDate(startOfWeek.getDate() + 6)
        endOfWeek.setHours(23, 59, 59, 999)

        const params = buildUnifiedEventsQuery({
          start: startOfWeek.toISOString(),
          end: endOfWeek.toISOString(),
          source: 'all',
          sourceType: sourceTypeFilter,
          calendarIds: selectedCalendarIds,
          sharedCalendarIds,
          includePersonal: includePersonalCalendar,
          semesterMode,
          includeWorkload: semesterMode,
        })

        const data = await fetchEventsJson<UnifiedEventsResponse>(`/api/unified/events?${params.toString()}`)
        const transformed: WeekEvent[] = (data.events ?? []).map((event) => {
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

  // Bucket once per (events, week, zoom) instead of re-filtering every event for
  // each of 7 columns, several times per render. The view re-renders on every
  // drag tick, hover and now-line tick, none of which change the events.
  const dayModels = useMemo(() => {
    const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    const timedByDay = new Map<string, WeekEvent[]>()
    const banners: WeekEvent[] = []
    for (const ev of events) {
      if (isBannerEvent(ev)) {
        banners.push(ev)
        continue
      }
      const key = dayKey(ev.startDate)
      const bucket = timedByDay.get(key)
      if (bucket) bucket.push(ev)
      else timedByDay.set(key, [ev])
    }

    const models = new Map<string, { banners: WeekEvent[]; positions: ReturnType<typeof computeEventPositions> }>()
    for (const day of weekDays) {
      const key = dayKey(day)
      const layoutEvents: LayoutEvent[] = (timedByDay.get(key) ?? []).map((ev) => {
        const { clampedStart, clampedEnd } = clampToDay(ev.startDate, ev.endDate, day)
        return { id: ev.id, start: clampedStart, end: clampedEnd, allDay: Boolean(ev.all_day) }
      })
      models.set(key, {
        // Every day the multi-day/all-day event covers, using the shared inclusive
        // range so an exclusive next-midnight end does not spill onto an extra day.
        banners: banners.filter((ev) => eventCoversDay(ev, day)),
        positions: computeEventPositions(layoutEvents, slotHeight),
      })
    }
    return { models, dayKey }
  }, [events, weekDays, slotHeight])

  const getBannerEventsForDay = (day: Date): WeekEvent[] =>
    dayModels.models.get(dayModels.dayKey(day))?.banners ?? []

  const getPositionsForDay = (day: Date) =>
    dayModels.models.get(dayModels.dayKey(day))?.positions ?? []

  const eventsById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events])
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

    // Optimistic update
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
        if (res.status === 404) {
          throw new Error('This event cannot be moved here (source or ID is read-only).')
        }
        throw new Error(body.error ?? 'Failed to move event')
      }
      toast({ title: 'Event moved', description: 'Event rescheduled.' })
      onEventDeleted?.() // trigger parent refresh
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Could not move event.', variant: 'destructive' })
      // Revert optimistic update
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
        {/* Header row */}
        <div className="grid grid-cols-8 min-w-[800px] border-b border-border shrink-0">
          <div className="border-r border-border w-16" />
          {weekDays.map((day) => (
            <div key={day.toISOString()} className="border-r border-border text-center py-2">
              <div className="text-xs font-medium text-muted-foreground">
                {day.toLocaleDateString(undefined, { weekday: 'short' })}
              </div>
              <div
                className={`text-lg font-semibold leading-tight ${
                  isToday(day) ? 'bg-primary text-primary-foreground rounded-full w-8 h-8 flex items-center justify-center mx-auto' : ''
                }`}
              >
                {day.getDate()}
              </div>
            </div>
          ))}
        </div>

        {/* All-day / multi-day banner row */}
        {weekDays.some((day) => getBannerEventsForDay(day).length > 0) && (
          <div className="grid grid-cols-8 min-w-[800px] border-b border-border shrink-0">
            <div className="border-r border-border w-16 text-[10px] text-muted-foreground text-right pr-1.5 pt-1">
              all-day
            </div>
            {weekDays.map((day) => {
              const bannerEvs = getBannerEventsForDay(day)
              const visible = bannerEvs.slice(0, 2)
              const overflow = bannerEvs.length - 2
              return (
                <div key={day.toISOString()} className="border-r border-border px-0.5 py-1 space-y-0.5 min-h-[28px]">
                  {visible.map((ev) => {
                    const color = eventColor(ev)
                    return (
                      <div
                        key={ev.id}
                        role="button"
                        tabIndex={0}
                        className="text-[10px] leading-tight px-1 py-px rounded truncate cursor-pointer hover:opacity-80 transition-opacity"
                        style={{
                          backgroundColor: `${color}30`,
                          borderLeft: `3px solid ${color}`,
                        }}
                        onClick={() => onEventClick(ev)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') onEventClick(ev)
                        }}
                      >
                        {ev.title}
                      </div>
                    )
                  })}
                  {overflow > 0 && (
                    <div className="text-[9px] text-muted-foreground px-1">+{overflow} more</div>
                  )}
                </div>
              )
            })}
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
          <div className="grid grid-cols-8 relative" style={{ height: `${24 * slotHeight}px` }}>
            {/* Time gutter */}
            <div className="border-r border-border w-16 relative">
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

            {/* Day columns */}
            {weekDays.map((day) => {
              const positions = getPositionsForDay(day)
              return (
                <div key={day.toISOString()} className="border-r border-border relative">
                  {/* Drop target time slots (30-min) */}
                  {HALF_HOURS.map(({ hour, minute }) => (
                    <TimeSlot
                      key={`${hour}-${minute}`}
                      day={day}
                      hour={hour}
                      minute={minute}
                      slotHeight={slotHeight}
                      onClick={() => {
                        const d = new Date(day)
                        d.setHours(hour, minute, 0, 0)
                        onTimeSlotClick(d)
                      }}
                    />
                  ))}

                  {/* Now indicator */}
                  {isToday(day) && (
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
                        onEventClick={onEventClick}
                        draggable={!disableDrag}
                      />
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Drag overlay — ghost that follows the cursor */}
      <DragOverlay>
        {activeEvent && (
          <div
            className="rounded-md px-1.5 py-1 shadow-lg opacity-80 pointer-events-none"
            style={{
              backgroundColor: `${eventColor(activeEvent)}40`,
              borderLeft: `3px solid ${eventColor(activeEvent)}`,
              width: 120,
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
