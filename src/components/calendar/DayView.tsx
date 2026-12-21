import { format } from 'date-fns';
import type { Event } from '@/types/event';

interface DayViewProps {
  currentDate: Date;
  events: Event[];
  onTimeSlotClick: (date: Date) => void;
  onEventDoubleClick: (event: Event) => void;
}

export function DayView({ currentDate, events, onTimeSlotClick, onEventDoubleClick }: DayViewProps) {
  return (
    <div className="flex-1 flex items-center justify-center">
      <p className="text-muted-foreground">
        Day view coming soon...
      </p>
    </div>
  );
} 