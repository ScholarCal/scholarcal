import { format } from "date-fns";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { Event } from "@/types/calendar";

interface EventListProps {
  selectedDate: Date;
  filteredEvents: Event[];
  onEventClick: (event: Event) => void;
}

export function EventList({ selectedDate, filteredEvents, onEventClick }: EventListProps) {
  return (
    <Card className="flex-1 p-4">
      <h2 className="text-xl font-semibold mb-4">
        Events for {format(selectedDate, 'MMMM d, yyyy')}
      </h2>
      <ScrollArea className="h-[500px] pr-4">
        <div className="space-y-4">
          {filteredEvents.length > 0 ? (
            filteredEvents.map((event) => (
              <Card 
                key={event.id} 
                className="p-4 hover:bg-accent cursor-pointer transition-colors"
                onClick={() => onEventClick(event)}
              >
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-medium">{event.title}</h3>
                    <p className="text-sm text-muted-foreground">
                      {format(event.startTime, 'h:mm a')} - {format(event.endTime, 'h:mm a')}
                    </p>
                  </div>
                  <span className="text-xs bg-primary/10 text-primary px-2 py-1 rounded-full">
                    {event.type}
                  </span>
                </div>
              </Card>
            ))
          ) : (
            <div className="text-center text-muted-foreground py-8">
              No events scheduled for this date
            </div>
          )}
        </div>
      </ScrollArea>
    </Card>
  );
}