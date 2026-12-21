import { useState, useEffect } from 'react';
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  isToday,
  addDays,
  subDays,
} from 'date-fns';
import { cn } from '@/lib/utils';
import type { Event } from '@/types/event';

interface MonthViewProps {
  currentDate: Date;
  onDateClick: (date: Date) => void;
  onDateDoubleClick: (date: Date) => void;
  refreshKey: number;
}

export function MonthView({ 
  currentDate, 
  onDateClick, 
  onDateDoubleClick,
  refreshKey 
}: MonthViewProps) {
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);

  // Get all days in the current month view
  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const days = eachDayOfInterval({ start: monthStart, end: monthEnd });

  // Add padding days at the start
  let paddingDaysStart: Date[] = [];
  for (let i = 0; i < monthStart.getDay(); i++) {
    paddingDaysStart.unshift(subDays(monthStart, i + 1));
  }

  // Add padding days at the end
  let paddingDaysEnd: Date[] = [];
  const remainingDays = 42 - (paddingDaysStart.length + days.length);
  for (let i = 0; i < remainingDays; i++) {
    paddingDaysEnd.push(addDays(monthEnd, i + 1));
  }

  // Combine all days
  const allDays = [...paddingDaysStart, ...days, ...paddingDaysEnd];

  // Fetch events for the current month
  useEffect(() => {
    async function fetchEvents() {
      try {
        const response = await fetch(
          `/api/events?startDate=${monthStart.toISOString()}&endDate=${monthEnd.toISOString()}`
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to fetch events: ${response.status} ${errorText}`);
        }
        
        const data = await response.json();
        setEvents(data);
      } catch (error) {
        console.error('Error fetching events:', error);
        // Handle error appropriately in the UI
      } finally {
        setLoading(false);
      }
    }

    fetchEvents();
  }, [currentDate]);

  // Group events by date
  const eventsByDate = events.reduce((acc, event) => {
    const date = format(new Date(event.start_time), 'yyyy-MM-dd');
    if (!acc[date]) acc[date] = [];
    acc[date].push(event);
    return acc;
  }, {} as Record<string, Event[]>);

  return (
    <div className="flex-1 grid grid-cols-7 gap-px bg-zinc-900 p-6 rounded-xl border border-zinc-800">
      {/* Weekday headers */}
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
        <div
          key={day}
          className="p-2 text-sm font-medium text-center text-zinc-400"
        >
          {day}
        </div>
      ))}

      {/* Calendar days */}
      {allDays.map((date, index) => {
        const dateKey = format(date, 'yyyy-MM-dd');
        const dayEvents = eventsByDate[dateKey] || [];
        
        return (
          <div key={date.toISOString()} className="relative p-0.5">
            <button
              onClick={() => onDateClick(date)}
              onDoubleClick={() => onDateDoubleClick(date)}
              className={cn(
                'w-full h-full aspect-square flex flex-col items-center justify-center',
                'rounded-full transition-colors',
                'hover:bg-zinc-800',
                {
                  'text-zinc-100': isSameMonth(date, currentDate),
                  'text-zinc-600': !isSameMonth(date, currentDate),
                  'bg-white text-zinc-900 hover:bg-white/90': isSameDay(date, currentDate),
                }
              )}
            >
              <span className="text-sm font-medium">
                {format(date, 'd')}
              </span>
              
              {/* Today indicator */}
              {isToday(date) && !isSameDay(date, currentDate) && (
                <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-blue-500" />
              )}
              
              {/* Event indicators */}
              {dayEvents.length > 0 && (
                <div className="absolute bottom-2 flex gap-0.5">
                  {dayEvents.slice(0, 3).map((_, i) => (
                    <div
                      key={i}
                      className={cn(
                        "w-1 h-1 rounded-full",
                        isSameDay(date, currentDate) 
                          ? "bg-zinc-900" 
                          : "bg-blue-500/70"
                      )}
                    />
                  ))}
                </div>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
} 