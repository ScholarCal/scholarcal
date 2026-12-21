import { Card } from "../ui/card";
import { Calendar } from "../ui/calendar";
import { format, isSameDay } from "date-fns";
type CalendarEvent = { startDate: string; [key: string]: unknown };

interface CalendarViewProps {
  selectedDate: Date;
  events: CalendarEvent[];
  onSelectDate: (date: Date | undefined) => void;
}

export function CalendarView({ selectedDate, events, onSelectDate }: CalendarViewProps) {
  const modifiers = {
    hasEvents: (date: Date) => events.some(event => isSameDay(new Date(event.startDate), date)),
    today: (date: Date) => isSameDay(date, new Date())
  };

  const modifiersStyles = {
    hasEvents: { 
      backgroundColor: 'hsl(var(--primary) / 0.1)',
      borderRadius: '50%'
    },
    today: { 
      borderColor: 'hsl(var(--primary))',
      borderWidth: '2px'
    }
  };
  const filterEventsByDate = (date: Date) => {
    return events.filter(event => isSameDay(new Date(event.startDate), date));
  };

  return (
    <Card className="p-4">
      <Calendar
        mode="single"
        selected={selectedDate}
        onSelect={onSelectDate}
        className="rounded-md"
        modifiers={modifiers}
        modifiersStyles={modifiersStyles}
        footer={
          <p className="text-sm text-muted-foreground mt-4">
            {events.some(event => isSameDay(new Date(event.startDate), selectedDate)) 
              ? `${filterEventsByDate(selectedDate).length} events on ${format(selectedDate, 'MMM d, yyyy')}`
              : 'No events on this date'}
          </p>
        }
      />
    </Card>
  );
}