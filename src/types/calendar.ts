export type CalendarView = 'month' | 'week' | 'day';

export interface Event {
  tags: any;
  id: string;
  title: string;
  description?: string;
  startTime: Date;
  endTime: Date;
  location?: string;
  attendees?: string[];
  color?: string;
  isAllDay?: boolean;
  type: 'personal' | 'call' | 'work';
  reminder?: boolean;
  recurrence?: {
    frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
    interval?: number;
    endDate?: Date;
    daysOfWeek?: number[];
  };
}

export interface TimeSlot {
  startTime: Date;
  endTime: Date;
  events: Event[];
}

export interface DayData {
  date: Date;
  events: Event[];
  isCurrentMonth: boolean;
  isToday: boolean;
}

export interface WeekData {
  startDate: Date;
  endDate: Date;
  days: DayData[];
}

export interface MonthData {
  month: number;
  year: number;
  weeks: WeekData[];
}
