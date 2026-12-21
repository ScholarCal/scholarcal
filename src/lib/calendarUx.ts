export type SourceTypeFilter = 'all' | 'assignment' | 'event'

// Multi-day coverage lives in the root `lib/` so the Capacitor client under
// `mobile/` can share it — that bundle cannot import from `src/`. Re-exported
// here so existing web callers keep importing from one place.
export {
  eventCoveredDayRange,
  eventCoversDay,
  eventDaysInRange,
  eventOverlapsDayRange,
  isMultiDayEvent,
  parseEventLocalDate,
  type DayCoverageEvent,
  groupEventsByDay,
  localDayKey,
} from '../../lib/calendarEventDays'

export type UnifiedEventLike = {
  provider?: 'canvas' | 'google' | 'local' | 'microsoft'
  source_type?: string | null
  source_type_label?: string | null
  course_context_code?: string | null
  course_name?: string | null
  completion_state?: 'completed' | 'pending' | null
  submission_state?: 'submitted' | 'missing' | 'graded' | null
}

export function normalizeSourceTypeLabel(value: string | null | undefined): 'Assignment' | 'Event' | null {
  if (!value) return null
  const lower = value.toLowerCase()
  if (lower === 'assignment') return 'Assignment'
  if (lower === 'event') return 'Event'
  return null
}

export function normalizeCourseLabel(contextCode: string | null | undefined, courseName: string | null | undefined): string | null {
  if (courseName?.trim()) return courseName.trim()
  const normalizedCode = contextCode?.replace(/^course_/i, '').trim()
  if (normalizedCode) return `Course ${normalizedCode}`
  return null
}

export function buildUnifiedEventsQuery(params: {
  start: string
  end: string
  source?: 'all' | 'canvas' | 'google' | 'local'
  sourceType?: SourceTypeFilter
  calendarIds?: string[]
  sharedCalendarIds?: string[]
  includePersonal?: boolean
  semesterMode?: boolean
  includeWorkload?: boolean
  includePublicHolidays?: boolean
  publicHolidayCalendarId?: string
  includeScheduleUploads?: boolean
}) {
  const search = new URLSearchParams({
    start: params.start,
    end: params.end,
    source: params.source ?? 'all',
  })

  if (params.sourceType && params.sourceType !== 'all') {
    search.set('source_type', params.sourceType)
  }

  if (params.semesterMode) search.set('semester_mode', '1')
  if (params.includeWorkload) search.set('include_workload', '1')
  if (params.includePublicHolidays) search.set('include_public_holidays', '1')
  if (params.includeScheduleUploads === false) search.set('include_schedule_uploads', '0')
  if (params.publicHolidayCalendarId?.trim()) {
    search.set('public_holiday_calendar_id', params.publicHolidayCalendarId.trim())
  }

  for (const id of params.calendarIds ?? []) {
    if (id.trim()) search.append('calendarIds[]', id.trim())
  }

  if (typeof params.includePersonal === 'boolean') {
    search.set('include_personal', params.includePersonal ? '1' : '0')
  }

  if (params.sharedCalendarIds) {
    search.set('shared_calendars_filtered', '1')
    for (const id of params.sharedCalendarIds) {
      if (id.trim()) search.append('sharedCalendarIds[]', id.trim())
    }
  }

  return search
}

export function getEventBadges(event: UnifiedEventLike): { course: string | null; sourceType: string | null; completion: string | null; submission: string | null } {
  return {
    course: normalizeCourseLabel(event.course_context_code, event.course_name),
    sourceType: normalizeSourceTypeLabel(event.source_type_label ?? event.source_type),
    completion: event.completion_state === 'completed' ? 'Completed' : null,
    submission: event.submission_state ? event.submission_state[0].toUpperCase() + event.submission_state.slice(1) : null,
  }
}
