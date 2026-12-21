export type CalendarView = 'month' | 'week' | 'day';

export type EventStatus = 'confirmed' | 'tentative' | 'cancelled' | 'scheduled' | 'completed' | 'negotiating';
export type ConferenceType = 'meet' | 'teams' | 'zoom' | 'none';

export interface Event {
  id: string;
  title: string;
  description?: string;
  location?: string;
  start_time: string;
  end_time: string;
  user_id: string;
  status?: EventStatus;
  is_recurring?: boolean;
  recurrence_rule?: string;
  created_at?: string;
  updated_at?: string;
  color?: string;
  tags?: string[];
  source_type?: string;
  source_type_label?: string;
  course_context_code?: string;
  course_name?: string;
  completion_state?: 'completed' | 'pending';
  submission_state?: 'submitted' | 'missing' | 'graded';
  kind?: 'event' | 'task_block';
  task_id?: string | null;
  provider?: 'canvas' | 'google' | 'local' | 'microsoft';
  /** When this event is an external mirror of a ScholarCal-owned event, the id
   *  of the underlying editable user_events row. Present ⇒ open the full editor. */
  owned_user_event_id?: string | null;
  all_day?: boolean;
  shared_calendar_id?: string | null;
  shared_calendar_name?: string | null;
  shared_calendar_role?: 'owner' | 'editor' | 'viewer' | null;
  is_read_only?: boolean;
  /** Attribution shown on a shared calendar: who added this event. */
  is_shared_personal?: boolean;
  creator_initials?: string | null;
  creator_name?: string | null;
  conference_type?: ConferenceType | null;
  conference_link?: string | null;
  conference_id?: string | null;
}

const MAX_CONFERENCE_LINK_LENGTH = 2_048;

/** Only expose a normal credential-free HTTPS URL for external navigation. */
export function safeConferenceHref(value: string | null | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate || candidate.length > MAX_CONFERENCE_LINK_LENGTH) return null;

  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function conferenceProviderLabel(
  type: ConferenceType | null | undefined,
  link?: string | null,
): string {
  if (type === 'meet') return 'Google Meet';
  if (type === 'teams') return 'Microsoft Teams';
  if (type === 'zoom') return 'Zoom';

  const href = safeConferenceHref(link);
  if (!href) return 'meeting';
  const hostname = new URL(href).hostname.toLowerCase();
  if (hostname === 'meet.google.com') return 'Google Meet';
  if (hostname === 'teams.microsoft.com' || hostname.endsWith('.teams.microsoft.com')) return 'Microsoft Teams';
  if (hostname === 'zoom.us' || hostname.endsWith('.zoom.us')) return 'Zoom';
  return 'meeting';
}

// Helper function to convert ISO string to Date
export function toDate(isoString: string): Date {
  return new Date(isoString);
}

// Helper function to ensure we have a Date object
export function ensureDate(dateOrString: Date | string): Date {
  return typeof dateOrString === 'string' ? new Date(dateOrString) : dateOrString;
}

export function isSameDay(date1: Date | string, date2: Date | string): boolean {
  const d1 = ensureDate(date1);
  const d2 = ensureDate(date2);
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

export function getDaysBetweenDates(startDate: Date | string, endDate: Date | string): Date[] {
  const dates: Date[] = [];
  let currentDate = ensureDate(startDate);
  const end = ensureDate(endDate);
  while (currentDate <= end) {
    dates.push(new Date(currentDate));
    currentDate.setDate(currentDate.getDate() + 1);
  }
  return dates;
}

export function getRecurringEventDates(event: Event, startDate: Date | string, endDate: Date | string): Date[] {
  if (!event.recurrence_rule) {
    return [ensureDate(event.start_time)];
  }

  const dates: Date[] = [];
  let currentDate = ensureDate(event.start_time);
  const recurrence = JSON.parse(event.recurrence_rule);
  const recurrenceEndDate = recurrence.endDate ? new Date(recurrence.endDate) : ensureDate(endDate);
  const start = ensureDate(startDate);

  while (currentDate <= recurrenceEndDate) {
    if (currentDate >= start) {
      dates.push(new Date(currentDate));
    }

    switch (recurrence.frequency) {
      case 'daily':
        currentDate.setDate(currentDate.getDate() + recurrence.interval);
        break;
      case 'weekly':
        currentDate.setDate(currentDate.getDate() + (7 * recurrence.interval));
        break;
      case 'monthly':
        currentDate.setMonth(currentDate.getMonth() + recurrence.interval);
        break;
      case 'yearly':
        currentDate.setFullYear(currentDate.getFullYear() + recurrence.interval);
        break;
      default:
        return dates; // Return accumulated dates if recurrence pattern is invalid
    }
  }

  return dates;
}
