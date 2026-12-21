'use client';import { updateCalendarEvent } from '@/lib/calendar/eventSave'
import { fetchEventsJson, eventsFailureMessage } from '@/lib/calendar/fetchEventsWithRetry'


import { useState, useEffect } from 'react';
import { NewEventModal } from '@/components/calendar/NewEventModal';
import { EventDetailsDialog } from '@/components/EventDetailsDialog';
import type { Event } from '@/types/event';
import { useToast } from './ui/use-toast';
import { format } from 'date-fns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { MapPin, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { buildUnifiedEventsQuery, getEventBadges, type SourceTypeFilter } from '@/lib/calendarUx';
import type { SharedCalendar } from '@/components/SharedCalendarsSidebar';
import { toClientEvents, type UnifiedEventsResponse } from '@/lib/calendar/unifiedEventMapper'

function isExternalEvent(event: Event): boolean {
  const provider = (event as any).provider
  return provider === 'google' || provider === 'microsoft' || provider === 'canvas'
}


interface EventsPanelProps {
  selectedDate: Date;
  refreshKey: number;
  userId: string;
  sourceTypeFilter?: SourceTypeFilter;
  selectedCalendarIds?: string[];
  sharedCalendarIds?: string[];
  includePersonalCalendar?: boolean;
  sharedCalendars?: SharedCalendar[];
  defaultCalendarId?: string | null;
  semesterMode?: boolean;
  onEventCreated?: () => void;
  onEventDeleted?: () => void;
}

export function EventsPanel({
  selectedDate,
  refreshKey,
  userId,
  sourceTypeFilter = 'all',
  selectedCalendarIds = [],
  sharedCalendarIds = [],
  includePersonalCalendar = true,
  sharedCalendars = [],
  defaultCalendarId = null,
  semesterMode = false,
  onEventCreated,
  onEventDeleted,
}: EventsPanelProps) {
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [externalDetailEvent, setExternalDetailEvent] = useState<Event | null>(null);
  const { toast } = useToast();

  const abortControllerRef = useState<{ current: AbortController | null }>(() => ({ current: null }))[0];

  const fetchEvents = async (signal?: AbortSignal) => {
    if (!userId) return;
    setLoading(true);
    try {
      const dayStart = new Date(selectedDate)
      dayStart.setHours(0, 0, 0, 0)
      const dayEnd = new Date(selectedDate)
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

      params.set('_r', String(refreshKey))
      const response = await fetch(`/api/unified/events?${params.toString()}`, {
        credentials: 'include',
        signal,
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Failed to fetch events')
      const data: UnifiedEventsResponse = await response.json()
      const mapped = toClientEvents(data.events, { userId })
      setEvents(mapped)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Error fetching events:', error);
      toast({ title: 'Could not load events', description: eventsFailureMessage(error), variant: 'destructive' })
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Cancel any in-flight request
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    fetchEvents(controller.signal)
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, refreshKey, userId, sourceTypeFilter, selectedCalendarIds.join(','), sharedCalendarIds.join(','), includePersonalCalendar, semesterMode]);

  const handleEventUpdate = async (eventId: string, eventData: Omit<Event, "id" | "created_at" | "updated_at" | "user_id">) => {
    await updateCalendarEvent(eventId, eventData)

    toast({ title: 'Saved', description: 'Event updated successfully.' })
    await fetchEvents()
    onEventCreated?.()
  }

  const handleEventDelete = async (eventId: string) => {
    const response = await fetch(`/api/events?id=${eventId}`, {
      method: 'DELETE',
      credentials: 'include',
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.error ?? 'Failed to delete event')
    }

    toast({ title: 'Deleted', description: 'Event deleted successfully.' })
    await fetchEvents()
    onEventDeleted?.()
  }

  const handleEventDelegate = async (data: any) => {
    try {
      if (!userId) throw new Error("Please sign in to delegate an event");
      if (!data.participants || data.participants.length === 0) {
        throw new Error("Please select at least one participant");
      }

      const payload = {
        host_agent_id: 'scholarcal-agent-' + userId,
        guest_agent: {
          agent_id: data.participants[0].email || 'unknown-guest',
          display_name: data.participants[0].name
        },
        title: data.title || 'Meeting',
        duration_minutes: data.params.durationMinutes || 30,
        timeframe_start: new Date(data.params.timeframeStart).toISOString(),
        timeframe_end: new Date(data.params.timeframeEnd + 'T23:59:59').toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        constraints: {
          min_notice_minutes: (data.params.minNoticeHours || 24) * 60,
          buffer_before_minutes: data.params.bufferMinutes || 5,
          buffer_after_minutes: data.params.bufferMinutes || 5,
          weekdays_only: data.params.weekdaysOnly || false
        },
        idempotency_key: crypto.randomUUID()
      };

      const response = await fetch('/api/agent-bookings/negotiations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Failed to delegate booking');
      }

      toast({
        title: "Agent Dispatched 🚀",
        description: "Your agent will now negotiate the meeting time.",
      });
      setIsEditModalOpen(false);
      await fetchEvents();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delegate booking",
        variant: "destructive"
      });
    }
  };

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle><Skeleton className="h-6 w-[200px]" /></CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-semibold">
            Events — {format(selectedDate, 'MMMM d, yyyy')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-4">
              No events for this day
            </p>
          ) : (
            events.map((event) => (
              <EventCard
                key={event.id}
                event={event}
                onClick={() => {
                  if (isExternalEvent(event)) {
                    setExternalDetailEvent(event)
                  } else {
                    setSelectedEvent(event)
                    setIsEditModalOpen(true)
                  }
                }}
              />
            ))
          )}
        </CardContent>
      </Card>

      {selectedEvent && (
        <NewEventModal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false)
            setSelectedEvent(null)
          }}
          onSave={async () => Promise.resolve()}
          onUpdate={handleEventUpdate}
          onDelete={handleEventDelete}
          onDelegate={handleEventDelegate}
          defaultDate={new Date(selectedEvent.start_time)}
          userId={userId}
          mode="edit"
          initialEvent={selectedEvent}
          readOnly={selectedEvent.is_read_only === true}
          calendarOptions={sharedCalendars}
          defaultCalendarId={defaultCalendarId}
        />
      )}

      {externalDetailEvent && (
        <EventDetailsDialog
          isOpen={!!externalDetailEvent}
          onClose={() => setExternalDetailEvent(null)}
          event={externalDetailEvent}
        />
      )}
    </>
  );
}

function EventCard({ event, onClick }: { event: Event; onClick: () => void }) {
  const color = (event as any).color as string | undefined
  const badges = getEventBadges(event as any)
  const start = new Date(event.start_time)
  const end = new Date(event.end_time)
  const isPointInTime = start.getTime() === end.getTime()
  const isNegotiating = event.status === 'negotiating'

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left border rounded-lg p-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        isNegotiating ? 'border-dashed opacity-55' : 'hover:bg-accent/50'
      }`}
    >
      {color && <div className={`h-0.5 w-full rounded-full mb-2 ${isNegotiating ? 'opacity-40' : 'opacity-70'}`} style={{ backgroundColor: color }} />}
      <p className="text-sm font-medium truncate">{isNegotiating ? `\u23F3 ${event.title}` : event.title}</p>
      <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
        <Clock className="h-3 w-3 shrink-0" />
        {isPointInTime
          ? `${format(start, 'h:mm a')} (due)`
          : `${format(start, 'h:mm a')} – ${format(end, 'h:mm a')}`}
      </div>
      {(badges.course || badges.sourceType || badges.completion || badges.submission) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {badges.course && <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{badges.course}</Badge>}
          {badges.sourceType && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{badges.sourceType}</Badge>}
          {badges.completion && <Badge variant="default" className="text-[10px] px-1.5 py-0">{badges.completion}</Badge>}
          {badges.submission && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{badges.submission}</Badge>}
        </div>
      )}
      {event.location && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
          <MapPin className="h-3 w-3 shrink-0" />
          <span className="truncate">{event.location}</span>
        </div>
      )}
    </button>
  );
}
