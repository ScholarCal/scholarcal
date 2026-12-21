'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { NewEventModal } from './NewEventModal';
import { EventDetailsDialog } from '@/components/EventDetailsDialog';
import type { Event } from '@/types/event';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/providers/AuthProvider';

interface EventsPanelProps {
  selectedDate: Date;
  refreshKey?: number;
  onEventCreated?: () => void;
  onEventDeleted?: () => void;
}

export function EventsPanel({ selectedDate, refreshKey = 0, onEventCreated, onEventDeleted }: EventsPanelProps) {
  const [events, setEvents] = useState<Event[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isEventDialogOpen, setIsEventDialogOpen] = useState(false);
  const [isDetailsDialogOpen, setIsDetailsDialogOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const { toast } = useToast();
  const { user } = useAuth();

  const fetchEvents = async () => {
    setIsLoading(true);
    try {
      if (!user) {
        throw new Error("Please sign in to view events");
      }

      // Format date to YYYY-MM-DD in local time zone
      const localDate = new Date(selectedDate.getTime() - selectedDate.getTimezoneOffset() * 60000);
      const dateStr = localDate.toISOString().split('T')[0];
      
      console.log('Fetching events for date:', {
        selectedDate: selectedDate.toISOString(),
        localDate: localDate.toISOString(),
        dateStr
      });
      
      const response = await fetch(`/api/events?date=${dateStr}`);
      
      if (!response.ok) throw new Error('Failed to fetch events');
      const data = await response.json();
      
      // Convert date strings to Date objects in local time zone
      const eventsWithDates = data.map((event: any) => ({
        id: event.id,
        title: event.title,
        start_time: new Date(event.start_time),
        end_time: new Date(event.end_time),
        description: event.description,
        location: event.location,
        status: event.status,
        color: event.color,
        is_recurring: !!event.recurrence,
        recurrence_rule: event.recurrence ? JSON.stringify(event.recurrence) : null,
        user_id: event.user_id,
        created_at: event.created_at,
        updated_at: event.updated_at
      }));
      
      console.log('Fetched events:', eventsWithDates); // Debug log
      setEvents(eventsWithDates);
    } catch (error) {
      console.error('Error fetching events:', error);
      toast({
        title: "Error",
        description: "Failed to load events",
        variant: "destructive"
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEvents();
  }, [selectedDate, refreshKey, user]);

  const handleEventSave = async (eventData: any) => {
    try {
      if (!user) {
        throw new Error("Please sign in to create events");
      }

      // Format the event data for the API, ensuring dates are in ISO format
      const formattedData = {
        title: eventData.title,
        start_time: eventData.start_time.toISOString(),
        end_time: eventData.end_time.toISOString(),
        description: eventData.description,
        location: eventData.location,
        status: eventData.status || "scheduled",
        color: eventData.color,
        is_recurring: !!eventData.recurrence,
        recurrence_rule: eventData.recurrence ? JSON.stringify(eventData.recurrence) : null,
        user_id: user.id
      };

      console.log('Sending event data:', formattedData);

      const response = await fetch('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formattedData),
      });

      if (!response.ok) {
        const errorData = await response.json();
        console.error('Server error:', errorData);
        throw new Error(errorData.details || 'Failed to create event');
      }
      
      await fetchEvents(); // Refresh the events list
      setIsEventDialogOpen(false);
      onEventCreated?.(); // Notify parent component
      
      toast({
        title: "Success",
        description: "Event created successfully"
      });
    } catch (error: any) {
      console.error('Error creating event:', error);
      toast({
        title: "Error",
        description: error.message || "Failed to create event",
        variant: "destructive"
      });
    }
  };

  const handleEventDelete = async (eventId: string) => {
    try {
      if (!user) {
        throw new Error("Please sign in to delete events");
      }

      const response = await fetch(`/api/events/${eventId}`, {
        method: 'DELETE'
      });
      if (!response.ok) throw new Error('Failed to delete event');
      
      await fetchEvents(); // Refresh the events list
      setIsDetailsDialogOpen(false);
      onEventDeleted?.(); // Notify parent component
      
      toast({
        title: "Success",
        description: "Event deleted successfully"
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to delete event",
        variant: "destructive"
      });
    }
  };

  const handleEventClick = (event: Event) => {
    setSelectedEvent(event);
    setIsDetailsDialogOpen(true);
  };

  const handleEventDelegate = async (data: any) => {
    try {
      if (!user) throw new Error("Please sign in to delegate an event");
      if (!data.participants || data.participants.length === 0) {
        throw new Error("Please select at least one participant");
      }

      const payload = {
        host_agent_id: 'scholarcal-agent-' + user.id,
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
      setIsEventDialogOpen(false);
      await fetchEvents();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delegate booking",
        variant: "destructive"
      });
    }
  };

  return (
    <div className="p-4 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold">Events for {selectedDate.toLocaleDateString()}</h2>
        <Button onClick={() => setIsEventDialogOpen(true)}>Add Event</Button>
      </div>

      {isLoading ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
        </div>
      ) : events.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          No events scheduled
        </div>
      ) : (
        <div className="flex-1 space-y-2 overflow-auto">
          {events.map((event) => (
            <div
              key={event.id}
              className="p-3 rounded-lg border border-border hover:bg-accent cursor-pointer"
              onClick={() => handleEventClick(event)}
            >
              <div className="font-medium">{event.title}</div>
              <div className="text-sm text-muted-foreground">
                {new Date(event.start_time).toLocaleTimeString()} - {new Date(event.end_time).toLocaleTimeString()}
              </div>
              {event.location && (
                <div className="text-sm text-muted-foreground">{event.location}</div>
              )}
            </div>
          ))}
        </div>
      )}

      <NewEventModal
        isOpen={isEventDialogOpen}
        onClose={() => setIsEventDialogOpen(false)}
        onSave={handleEventSave}
        onDelegate={handleEventDelegate}
        defaultDate={selectedDate}
        userId={user?.id ?? ''}
      />

      {selectedEvent && (
        <EventDetailsDialog
          isOpen={isDetailsDialogOpen}
          onClose={() => {
            setIsDetailsDialogOpen(false);
            setSelectedEvent(null);
          }}
          event={selectedEvent}
          onUpdated={() => {
            setIsDetailsDialogOpen(false);
            fetchEvents();
          }}
          onDeleted={() => {
            setIsDetailsDialogOpen(false);
            setSelectedEvent(null);
            fetchEvents();
            onEventDeleted?.();
          }}
        />
      )}
    </div>
  );
} 