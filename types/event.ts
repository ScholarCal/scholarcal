export interface Event {
  id: string;
  title: string;
  startDate: Date;
  endDate: Date;
  color?: string;
  isRecurring?: boolean;
  recurrence?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval: number;
    daysOfWeek?: number[];
    endDate?: Date;
    count?: number;
  };
}

export interface DraggableEvent {
  id: string;
  title: string;
  startDate: Date;
  endDate: Date;
  location?: string;
  description?: string;
  isDragging?: boolean;
  originalDate?: Date;
}

export type CalendarView = 'month' | 'week' | 'day'

export function isSameDay(date1: Date, date2: Date): boolean {
  return (
    date1.getDate() === date2.getDate() &&
    date1.getMonth() === date2.getMonth() &&
    date1.getFullYear() === date2.getFullYear()
  )
}

export function getDaysBetweenDates(startDate: Date, endDate: Date): Date[] {
  const dates: Date[] = []
  const current = new Date(startDate)

  while (current <= endDate) {
    dates.push(new Date(current))
    current.setDate(current.getDate() + 1)
  }

  return dates
}

export function getRecurringEventDates(event: Event, rangeStart: Date, rangeEnd: Date): Date[] {
  if (!event.recurrence) return [event.startDate]

  const dates: Date[] = []
  const start = new Date(event.startDate)
  const end = event.recurrence.endDate || rangeEnd
  const { frequency, interval } = event.recurrence

  while (start <= end) {
    if (start >= rangeStart && start <= rangeEnd) {
      if (frequency === 'weekly' && event.recurrence.daysOfWeek) {
        if (event.recurrence.daysOfWeek.includes(start.getDay())) {
          dates.push(new Date(start))
        }
      } else {
        dates.push(new Date(start))
      }
    }

    switch (frequency) {
      case 'daily':
        start.setDate(start.getDate() + interval)
        break
      case 'weekly':
        start.setDate(start.getDate() + (interval * 7))
        break
      case 'monthly':
        start.setMonth(start.getMonth() + interval)
        break
      case 'yearly':
        start.setFullYear(start.getFullYear() + interval)
        break
    }

    if (event.recurrence.count && dates.length >= event.recurrence.count) {
      break
    }
  }

  return dates
}