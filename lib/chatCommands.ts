import { addDays, nextDay, parse, parseISO, format, setHours, setMinutes, startOfToday, Day } from 'date-fns';
import type { Event } from '@/types/calendar';

interface CommandResult {
  type: 'ADD_EVENT' | 'SHOW_EVENTS' | 'UNKNOWN';
  data?: Partial<Event>;
  date?: Date;
  response: string;
}

const DAYS: { [key: string]: Day } = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6
} as const;

function parseDate(dateStr: string): Date {
  const today = startOfToday();
  dateStr = dateStr.toLowerCase();

  // Handle "today"
  if (dateStr.includes('today')) {
    return today;
  }

  // Handle "tomorrow"
  if (dateStr.includes('tomorrow')) {
    return addDays(today, 1);
  }

  // Handle "next [day]"
  if (dateStr.includes('next')) {
    const dayMatch = Object.keys(DAYS).find(day => dateStr.includes(day));
    if (dayMatch) {
      return nextDay(today, DAYS[dayMatch as keyof typeof DAYS]);
    }
  }

  // Handle "on [day]"
  if (dateStr.includes('on')) {
    const dayMatch = Object.keys(DAYS).find(day => dateStr.includes(day));
    if (dayMatch) {
      let targetDate = nextDay(today, DAYS[dayMatch as keyof typeof DAYS]);
      // If the day has already passed this week, get next week's occurrence
      if (targetDate < today) {
        targetDate = addDays(targetDate, 7);
      }
      return targetDate;
    }
  }

  // Handle relative days (e.g., "in 3 days")
  const daysMatch = dateStr.match(/in\s+(\d+)\s+days?/i);
  if (daysMatch) {
    return addDays(today, parseInt(daysMatch[1]));
  }

  // Handle specific dates (e.g., "january 15")
  const monthMatch = dateStr.match(/(\w+)\s+(\d+)/i);
  if (monthMatch) {
    const [_, month, day] = monthMatch;
    const date = parse(`${month} ${day}`, 'MMMM d', new Date());
    // If the date has passed this year, use next year
    if (date < today) {
      date.setFullYear(date.getFullYear() + 1);
    }
    return date;
  }

  return today;
}

function parseTime(timeStr: string): string {
  // Default to 9 AM if no time specified
  const defaultTime = '09:00';

  if (!timeStr) return defaultTime;

  timeStr = timeStr.toLowerCase().trim();

  // Handle "noon" and "midnight"
  if (timeStr === 'noon') return '12:00';
  if (timeStr === 'midnight') return '00:00';
  
  // Extract hours, minutes, and period (am/pm)
  const timeRegex = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;
  const match = timeStr.match(timeRegex);
  
  if (match) {
    let [_, hours, minutes, period] = match;
    let hour = parseInt(hours, 10);
    
    // Convert to 24-hour format
    if (period) {
      if (period.toLowerCase() === 'pm' && hour < 12) {
        hour += 12;
      } else if (period.toLowerCase() === 'am' && hour === 12) {
        hour = 0;
      }
    }
    
    // Ensure hour is in valid range
    hour = Math.min(23, Math.max(0, hour));
    
    // Format the time
    return `${hour.toString().padStart(2, '0')}:${minutes || '00'}`;
  }

  return defaultTime;
}

export function parseCommand(command: string): CommandResult {
  const lowercaseCommand = command.toLowerCase();

  // Add event command
  if (lowercaseCommand.includes('add') || lowercaseCommand.includes('create')) {
    const timeMatch = command.match(/\b(\d{1,2}(?::\d{2})?(?:\s*[ap]m)?)\b/i);
    const dateMatch = command.match(/(?:today|tomorrow|next\s+\w+|on\s+\w+|in\s+\d+\s+days?|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d+)/i);
    
    // Parse date and time
    const eventDate = dateMatch ? parseDate(dateMatch[0]) : new Date();
    const eventTime = timeMatch ? parseTime(timeMatch[1]) : '09:00';

    // Extract title - everything between "add" and the time
    let title = command;
    
    // Remove "add" or "create" from the beginning
    if (title.toLowerCase().startsWith('add ')) {
      title = title.slice(4);
    } else if (title.toLowerCase().startsWith('create ')) {
      title = title.slice(7);
    }
    
    // Remove time and date references
    if (timeMatch) {
      title = title.replace(timeMatch[0], '');
    }
    if (dateMatch) {
      title = title.replace(dateMatch[0], '');
    }
    
    // Clean up the title
    title = title
      .replace(/\bat\b/i, '') // Remove "at" preposition
      .replace(/\s+/g, ' ') // Replace multiple spaces with single space
      .trim();

    // Use "New Event" if no title was extracted
    if (!title) {
      title = 'New Event';
    }

    // Determine event type based on keywords
    let type: 'personal' | 'call' | 'work' = 'personal';  // Default to personal
    if (lowercaseCommand.includes('call')) type = 'call';
    if (lowercaseCommand.includes('meeting') || lowercaseCommand.includes('project')) type = 'work';

    // Format the time for display
    const formattedTime = format(parseISO(`2000-01-01T${eventTime}`), 'h:mm a');

    return {
      type: 'ADD_EVENT',
      data: {
        title,
        startTime: eventDate,
        endTime: eventDate,
        type,
        reminder: true
      },
      response: `I'll create a ${type} event "${title}" on ${format(eventDate, 'MMMM d')} at ${formattedTime}.`
    };
  }

  // Show events command
  if (lowercaseCommand.includes('show') || lowercaseCommand.includes('list')) {
    const dateMatch = command.match(/(?:today|tomorrow|next\s+\w+|on\s+\w+|in\s+\d+\s+days?|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d+)/i);
    const targetDate = dateMatch ? parseDate(dateMatch[0]) : new Date();

    return {
      type: 'SHOW_EVENTS',
      date: targetDate,
      response: `I'll show you the events for ${format(targetDate, 'MMMM d')}.`
    };
  }

  return {
    type: 'UNKNOWN',
    response: "I'm not sure what you'd like to do. You can ask me to add events or show events for specific dates. Try saying something like 'Add a meeting tomorrow at 2pm' or 'Show my events for next Monday'."
  };
}