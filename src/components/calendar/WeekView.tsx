import { format } from 'date-fns';

interface WeekViewProps {
  selectedDate: Date;
  onDateSelect: (date: Date) => void;
}

export function WeekView({ selectedDate, onDateSelect }: WeekViewProps) {
  return (
    <div className="flex-1 flex items-center justify-center">
      <p className="text-muted-foreground">
        Week view coming soon...
      </p>
    </div>
  );
} 