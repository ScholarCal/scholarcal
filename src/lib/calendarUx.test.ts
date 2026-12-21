import { describe, expect, it } from 'vitest'
import {
  buildUnifiedEventsQuery,
  eventCoveredDayRange,
  eventCoversDay,
  getEventBadges,
  isMultiDayEvent,
  normalizeCourseLabel,
  normalizeSourceTypeLabel,
} from './calendarUx'

describe('calendarUx helpers', () => {
  it('TC-SCUX-01A: buildUnifiedEventsQuery appends source_type and calendarIds[] filters', () => {
    const params = buildUnifiedEventsQuery({
      start: '2026-03-01T00:00:00Z',
      end: '2026-03-02T00:00:00Z',
      source: 'all',
      sourceType: 'assignment',
      calendarIds: ['cal-1', 'cal-2'],
    })

    expect(params.get('source_type')).toBe('assignment')
    expect(params.getAll('calendarIds[]')).toEqual(['cal-1', 'cal-2'])
  })

  it('TC-SCUX-01B: semester mode query enables backend semester + workload flags', () => {
    const params = buildUnifiedEventsQuery({
      start: '2026-02-01T00:00:00Z',
      end: '2026-02-29T23:59:59Z',
      semesterMode: true,
      includeWorkload: true,
    })

    expect(params.get('semester_mode')).toBe('1')
    expect(params.get('include_workload')).toBe('1')
  })

  it('sends the personal-calendar projection explicitly in both directions', () => {
    const visible = buildUnifiedEventsQuery({
      start: '2026-03-01T00:00:00Z',
      end: '2026-03-02T00:00:00Z',
      sharedCalendarIds: ['shared-1'],
      includePersonal: true,
    })
    const hidden = buildUnifiedEventsQuery({
      start: '2026-03-01T00:00:00Z',
      end: '2026-03-02T00:00:00Z',
      sharedCalendarIds: ['shared-1'],
      includePersonal: false,
    })

    expect(visible.get('include_personal')).toBe('1')
    expect(hidden.get('include_personal')).toBe('0')
  })

  it('TC-SCUX-02A: normalize source type labels', () => {
    expect(normalizeSourceTypeLabel('assignment')).toBe('Assignment')
    expect(normalizeSourceTypeLabel('event')).toBe('Event')
    expect(normalizeSourceTypeLabel('QUIZ')).toBeNull()
  })

  it('TC-SCUX-02B: normalize course label prefers course name for consistency', () => {
    expect(normalizeCourseLabel('course_987', 'Biology')).toBe('Biology')
    expect(normalizeCourseLabel('course_987', null)).toBe('Course 987')
    expect(normalizeCourseLabel(null, null)).toBeNull()
  })

  it('TC-SCUX-02C: getEventBadges returns normalized badge values + status overlays', () => {
    const badges = getEventBadges({
      source_type: 'assignment',
      course_context_code: 'course_101',
      course_name: 'Chem 101',
      completion_state: 'completed',
      submission_state: 'submitted',
    })
    expect(badges.course).toBe('Chem 101')
    expect(badges.sourceType).toBe('Assignment')
    expect(badges.completion).toBe('Completed')
    expect(badges.submission).toBe('Submitted')
  })

  it('shows an inclusive all-day trip on every covered day without spilling past its end', () => {
    const trip = {
      start_time: '2026-07-21T04:00:00.000Z',
      end_time: '2026-08-21T04:00:00.000Z',
      all_day: true,
    }

    const range = eventCoveredDayRange(trip)
    expect(range.start.getFullYear()).toBe(2026)
    expect(range.start.getMonth()).toBe(6)
    expect(range.start.getDate()).toBe(21)
    expect(range.end.getFullYear()).toBe(2026)
    expect(range.end.getMonth()).toBe(7)
    expect(range.end.getDate()).toBe(20)
    expect(isMultiDayEvent(trip)).toBe(true)
    expect(eventCoversDay(trip, new Date(2026, 6, 21))).toBe(true)
    expect(eventCoversDay(trip, new Date(2026, 7, 10))).toBe(true)
    expect(eventCoversDay(trip, new Date(2026, 7, 20))).toBe(true)
    expect(eventCoversDay(trip, new Date(2026, 7, 21))).toBe(false)
  })
})
