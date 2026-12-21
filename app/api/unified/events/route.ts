import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { fetchPublicHolidayEvents } from '@/lib/publicCalendars/holidays'
import { dedupeHolidays, normalizeHolidayTitle } from '@/lib/calendar/holidayDedup'
import { birthdayOccurrences } from '@/lib/calendar/birthdayEvents'
import { loadBirthdayPeople } from '@/lib/calendar/birthdayFeed'
import { projectOpenEndedSeriesRows } from '@/lib/calendar/openEndedSeries'
import { parseSeriesOccurrenceId } from '@/lib/calendar/seriesOccurrenceId'
import { dedupeIcalSubscriptionEvents } from '@/lib/calendar/icalDedup'
import { dedupeScheduleUploadCalendarCopies } from '@/lib/calendar/localScheduleDedup'
import { buildEventColorContext } from '@/lib/calendar/eventColorContext'
import { isRenderableHex } from '@/lib/calendar/eventColors'
import { fetchAuthUsers } from '@/lib/auth/authUserLookup'
import { resolveUserDisplayName } from '@/lib/auth/authUser'
import { listAccessibleSharedCalendars, type SharedCalendarRole } from '@/lib/sharedCalendars/access'
import {
  eventBelongsToCalendarProjection,
  resolveIncludePersonalEvents,
} from '@/lib/sharedCalendars/eventProjection'

type UnifiedEvent = {
  id: string
  provider: 'canvas' | 'google' | 'microsoft' | 'local'
  source?: string | null
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string
  commitment_state: string | null
  source_type: string | null
  source_type_label: 'assignment' | 'event' | null
  external_event_id: string | null
  external_calendar_id: string | null
  source_metadata: Record<string, unknown> | null
  course_context_code: string | null
  course_name: string | null
  color: string | null
  completion_state: 'completed' | 'pending'
  submission_state: 'submitted' | 'missing' | 'graded' | null
  conference_link: string | null
  conference_type?: 'meet' | 'teams' | 'zoom' | 'none' | null
  conference_id?: string | null
  kind?: 'event' | 'task_block'
  task_id?: string | null
  shared_calendar_id?: string | null
  shared_calendar_name?: string | null
  shared_calendar_role?: SharedCalendarRole | null
  is_read_only?: boolean
  is_shared_personal?: boolean
  creator_initials?: string | null
  creator_name?: string | null
  // Set on an external mirror whose ScholarCal-owned source event was deduped
  // out of the feed. Carries the local user_events id so the UI can edit the
  // owned event instead of treating the provider copy as read-only.
  owned_user_event_id?: string | null
}

type LocalUserEventRow = {
  id: string
  user_id?: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
  source?: string | null
  location?: string | null
  color?: string | null
  conference_link?: string | null
  conference_type?: 'meet' | 'teams' | 'zoom' | 'none' | null
  conference_id?: string | null
  kind?: 'event' | 'task_block'
  task_id?: string | null
  shared_calendar_id?: string | null
  all_day?: boolean | null
  recurrence_rule?: string | null
  /** Set on a generated later occurrence of a series with no end (see openEndedSeries). */
  series_root_id?: string
}

type ExternalEventRow = {
  id: string
  provider: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string | null
  source_type: string | null
  external_event_id: string
  external_calendar_id: string
  source_metadata: unknown
}

type ExternalCalendarRow = {
  external_id: string
  context_code: string | null
  name: string
}

type EventLinkRow = {
  user_event_id: string
  external_event_id: string
  link_type: string
}

type WeeklyWorkloadSummary = {
  week_start: string
  week_end: string
  total_events: number
  assignments: number
  completed: number
  pending: number
}

export const dynamic = 'force-dynamic'

/**
 * A PostgREST builder sends its request only once something awaits it. This
 * starts one immediately so it can overlap other work and be awaited later.
 */
function startQuery<T>(query: PromiseLike<T>): Promise<T> {
  return Promise.resolve(query)
}

function parseIsoDate(value: string): Date | null {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed
}

// Keep attendee email addresses out of list responses and calendar projections.
function calendarMetadata(value: unknown) {
  const metadata = toRecord(value)
  if (!metadata || !('attendees' in metadata)) return metadata
  const safe = { ...metadata }
  delete safe.attendees
  return safe
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function normalizeSourceType(value: string | null): 'assignment' | 'event' | null {
  if (!value) return null
  const lower = value.toLowerCase()
  if (lower === 'assignment' || lower === 'event') return lower
  return null
}

function normalizeSubmissionState(metadata: Record<string, unknown> | null): 'submitted' | 'missing' | 'graded' | null {
  if (!metadata) return null
  const maybe = (metadata.submission_state ?? metadata.workflow_state ?? metadata.submissionStatus) as string | undefined
  if (!maybe) return null
  const lower = maybe.toLowerCase()
  if (lower.includes('grade')) return 'graded'
  if (lower.includes('submit')) return 'submitted'
  if (lower.includes('missing') || lower.includes('late')) return 'missing'
  return null
}

function pickCourseContext(metadata: Record<string, unknown> | null, externalCalendarId: string | null): string | null {
  const contextFromMetadata = metadata?.context_code
  if (typeof contextFromMetadata === 'string' && contextFromMetadata.trim()) return contextFromMetadata

  const courseId = metadata?.course_id
  if (typeof courseId === 'number' && Number.isFinite(courseId)) return `course_${courseId}`
  if (typeof courseId === 'string' && courseId.trim()) return `course_${courseId.trim()}`

  if (externalCalendarId?.startsWith('course_')) return externalCalendarId
  return null
}

function normalizeAssignmentTimes(
  sourceType: string | null,
  startTime: string,
  endTime: string,
  _metadata: Record<string, unknown> | null
): { start_time: string; end_time: string } {
  if (normalizeSourceType(sourceType) !== 'assignment') {
    return { start_time: startTime, end_time: endTime }
  }

  // Assignments always display at due date. In external_events, end_time = due_at.
  // Legacy data had start_time = unlock_at (weeks/months before due); end_time is
  // always the authoritative due date regardless of legacy vs current data.
  const parsedEnd = parseIsoDate(endTime)
  if (parsedEnd) {
    const iso = parsedEnd.toISOString()
    return { start_time: iso, end_time: iso }
  }

  return { start_time: startTime, end_time: endTime }
}

function stripProviderPrefix(title: string): string {
  return title.replace(/^\[(canvas|google|local|microsoft)\]\s*/i, '').trim()
}

function normalizeLegacyCanvasTitle(title: string): string {
  return stripProviderPrefix(title).toLowerCase()
}

function normalizeComparableTitle(title: string): string {
  return stripProviderPrefix(title)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .trim()
}

function isIcalLocalSource(source: string | null | undefined): boolean {
  if (!source) return false
  const s = source.toLowerCase()
  return s.includes('ical') || s.includes('ics')
}

function computeWeeklyWorkload(events: UnifiedEvent[]): WeeklyWorkloadSummary[] {
  const buckets = new Map<string, WeeklyWorkloadSummary>()

  for (const event of events) {
    const d = new Date(event.start_time)
    const day = d.getDay()
    const start = new Date(d)
    start.setDate(d.getDate() - day)
    start.setHours(0, 0, 0, 0)
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    end.setHours(23, 59, 59, 999)

    const key = start.toISOString()
    const existing = buckets.get(key) ?? {
      week_start: start.toISOString(),
      week_end: end.toISOString(),
      total_events: 0,
      assignments: 0,
      completed: 0,
      pending: 0,
    }

    existing.total_events += 1
    if ((event.source_type_label ?? event.source_type) === 'assignment') existing.assignments += 1
    if (event.completion_state === 'completed') existing.completed += 1
    else existing.pending += 1
    buckets.set(key, existing)
  }

  return Array.from(buckets.values()).sort((a, b) => new Date(a.week_start).getTime() - new Date(b.week_start).getTime())
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase, user } = auth

    const { searchParams } = new URL(request.url)
    const startParam = searchParams.get('start')
    const endParam = searchParams.get('end')
    const sourceParam = (searchParams.get('source') ?? 'all').toLowerCase()
    const sourceTypeParam = searchParams.get('source_type')?.toLowerCase() ?? null
    const semesterMode = ['1', 'true', 'yes'].includes((searchParams.get('semester_mode') ?? '').toLowerCase())
    const includeWorkload = ['1', 'true', 'yes'].includes((searchParams.get('include_workload') ?? '').toLowerCase())
    const includeScheduleUploads = !['0', 'false', 'no'].includes((searchParams.get('include_schedule_uploads') ?? '').toLowerCase())
    const includePublicHolidaysParam = searchParams.get('include_public_holidays')
    const includePublicHolidaysFromQuery = ['1', 'true', 'yes'].includes((includePublicHolidaysParam ?? '').toLowerCase())
    const publicHolidayCalendarIdFromQuery = searchParams.get('public_holiday_calendar_id') ?? undefined
    const calendarIds = searchParams
      .getAll('calendarIds[]')
      .map((v) => v.trim())
      .filter(Boolean)
    const sharedCalendarsFiltered = searchParams.get('shared_calendars_filtered') === '1'
    const sharedCalendarIds = searchParams
      .getAll('sharedCalendarIds[]')
      .map((v) => v.trim())
      .filter(Boolean)
    const includePersonal = resolveIncludePersonalEvents(
      searchParams.get('include_personal'),
      sharedCalendarsFiltered,
    )

    if (!startParam || !endParam) {
      return NextResponse.json(
        { error: 'Missing required query params: start and end' },
        { status: 400 }
      )
    }

    const start = parseIsoDate(startParam)
    const end = parseIsoDate(endParam)

    if (!start || !end) {
      return NextResponse.json(
        { error: 'Invalid start or end datetime. Use ISO 8601 format.' },
        { status: 400 }
      )
    }

    if (end <= start) {
      return NextResponse.json(
        { error: 'Invalid range: end must be after start' },
        { status: 400 }
      )
    }

    if (!['all', 'canvas', 'google', 'microsoft', 'local'].includes(sourceParam)) {
      return NextResponse.json(
        { error: "Invalid source. Use one of: 'all', 'canvas', 'google', 'microsoft', 'local'" },
        { status: 400 }
      )
    }

    if (sourceTypeParam && !['event', 'assignment'].includes(sourceTypeParam)) {
      return NextResponse.json(
        { error: "Invalid source_type. Use one of: 'event', 'assignment'" },
        { status: 400 }
      )
    }

    const userId = user.id
    const startIso = start.toISOString()
    const endIso = end.toISOString()
    // Best-effort: the negotiation overlay is decoration, never a reason to
    // fail the feed, so a missing table or profile just means no overlay.
    const loadAgentProfileId = async (): Promise<string | null> => {
      try {
        const { data } = await supabase
          .from('agent_profiles')
          .select('id')
          .eq('user_id', userId)
          .single()
        return (data as { id?: string } | null)?.id ?? null
      } catch {
        return null
      }
    }

    // Every month the grid mounts pays this route once, so each serial await
    // here shows up directly as scroll lag. These five lookups depend only on
    // the user, so they travel together.
    const [
      { data: settingsRows },
      accessibleSharedCalendars,
      { data: ownedMemberships },
      { data: myMemberships },
      agentProfileId,
    ] = await Promise.all([
      supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', userId as never),
      listAccessibleSharedCalendars(supabase, userId),
      supabase
        .from('shared_calendar_members')
        .select('user_id, calendar_id, shared_calendars(owner_id, calendar_type)')
        .eq('can_view_owner_calendar', true),
      supabase
        .from('shared_calendar_members')
        .select('calendar_id, can_view_owner_calendar, shared_calendars(owner_id, default_member_visibility, calendar_type)')
        .eq('user_id', userId),
      loadAgentProfileId(),
    ])
    const settingsRow = Array.isArray(settingsRows) ? (settingsRows[0] as Record<string, unknown> | undefined) : undefined
    const includePublicHolidays = includePublicHolidaysParam !== null
      ? includePublicHolidaysFromQuery
      : Boolean(settingsRow?.show_public_holidays)
    const publicHolidayCalendarId = publicHolidayCalendarIdFromQuery
      ?? (settingsRow?.public_holiday_calendar_id as string | undefined)
    const accessibleSharedCalendarIds = new Set(accessibleSharedCalendars.map((calendar) => calendar.id))
    const visibleSharedCalendarIds = sharedCalendarsFiltered
      ? sharedCalendarIds.filter((id) => accessibleSharedCalendarIds.has(id))
      : Array.from(accessibleSharedCalendarIds)
    const visibleSharedCalendarIdSet = new Set(visibleSharedCalendarIds)
    const sharedCalendarById = new Map(accessibleSharedCalendars.map((calendar) => [calendar.id, calendar]))

    // --- Task 6: Fetch other members' personal events ---
    const allowedUserIds = new Set<string>()
    const personalShareCalendarIdsByUserId = new Map<string, Set<string>>()
    const allowPersonalShareThroughCalendar = (sharedUserId: string, calendarId: string) => {
      if (!visibleSharedCalendarIdSet.has(calendarId)) return
      allowedUserIds.add(sharedUserId)
      const calendarIds = personalShareCalendarIdsByUserId.get(sharedUserId) ?? new Set<string>()
      calendarIds.add(calendarId)
      personalShareCalendarIdsByUserId.set(sharedUserId, calendarIds)
    }

    // Fetch memberships to identify calendar type & visibility
    // 1. Calendars user owns: see personal events of members who shared visibility
    if (ownedMemberships) {
      for (const m of ownedMemberships) {
        const cal = m.shared_calendars as any
        if (cal && cal.owner_id === userId && (cal.calendar_type === 'collaborative' || cal.calendar_type === 'work')) {
          if (m.user_id && m.user_id !== userId) {
            allowPersonalShareThroughCalendar(m.user_id, m.calendar_id)
          }
        }
      }
    }

    // 2. Calendars user is a member of: see owner's personal events if default visibility is enabled
    // or if user's membership has can_view_owner_calendar = true
    if (myMemberships) {
      for (const m of myMemberships) {
        const cal = m.shared_calendars as any
        if (cal && cal.owner_id && cal.owner_id !== userId && (cal.calendar_type === 'collaborative' || cal.calendar_type === 'work')) {
          if (cal.default_member_visibility || m.can_view_owner_calendar) {
            allowPersonalShareThroughCalendar(cal.owner_id, m.calendar_id)
          }
        }
      }
    }

    // Initials utility
    const getInitials = (email: string | null | undefined, name?: string | null): string => {
      if (name) {
        const parts = name.trim().split(/\s+/)
        if (parts.length >= 2) {
          return (parts[0][0] + parts[1][0]).toUpperCase()
        }
        if (parts.length === 1 && parts[0].length > 0) {
          return parts[0].substring(0, 2).toUpperCase()
        }
      }
      if (email) {
        const localPart = email.split('@')[0]
        return localPart.substring(0, 2).toUpperCase()
      }
      return 'U'
    }

    // Fetch user profiles & fallback emails
    const profilesMap = new Map<string, { initials: string; name: string }>()
    const fallbackEmailMap = new Map<string, string>()

    const loadMemberIdentity = async () => {
      if (allowedUserIds.size === 0) return
      // Was a select on `profiles`, a table no migration creates. The error was
      // discarded, so the map stayed empty and every member rendered with
      // fallback initials instead of their name - silently, for as long as it
      // has existed. Names live on the auth user.
      const [authUsers, { data: allMembers }] = await Promise.all([
        fetchAuthUsers(supabase, Array.from(allowedUserIds)),
        supabase
          .from('shared_calendar_members')
          .select('user_id, invited_email'),
      ])
      for (const [id, authUser] of authUsers) {
        const fullName = resolveUserDisplayName(authUser)
        profilesMap.set(id, {
          initials: getInitials(authUser.email, fullName),
          name: fullName,
        })
      }

      if (allMembers) {
        for (const m of allMembers) {
          if (m.user_id && m.invited_email) {
            fallbackEmailMap.set(m.user_id, m.invited_email)
          }
        }
      }
    }

    // One precedence chain for every branch below. Previously each branch settled
    // colour on its own and they disagreed — most visibly, a shared calendar's
    // colour was applied ahead of the event's own, so two people sharing a
    // calendar could not tell their events apart.
    const events: UnifiedEvent[] = []
    const externalCalendarIds = new Set<string>()
    // Ids of events whose colour a person actually chose. Once a colour is
    // resolved onto the response it is indistinguishable from a derived one, so
    // semester-mode regrouping needs this to know what it must not overwrite.
    const explicitlyColoredEventIds = new Set<string>()

    const wantsLocal = sourceParam === 'local' || sourceParam === 'all'
    const loadLocalRows = async () => {
    if (!wantsLocal) return null
    // Optional columns that may not exist in the DB yet. When a column is
    // missing Postgres returns error 42703 — we strip it and retry.
    // `user_id` is in the base set, not the optional one: it has been NOT NULL
    // since the table was created, and it is what tells us which member of a
    // shared calendar an event belongs to — without it every member's events
    // render in the same colour.
    const baseFields = ['id', 'user_id', 'title', 'description', 'start_time', 'end_time', 'status']
    const optionalFields = [
      'source', 'color', 'location', 'kind', 'task_id',
      'conference_link', 'conference_type', 'conference_id',
      'shared_calendar_id', 'all_day',
    ]
    let fields = [...baseFields, ...optionalFields]
    const supportedOptional = new Set(optionalFields)

    let localRows: LocalUserEventRow[] | null = null
    let localError: { code: string; message: string; details: unknown; hint: unknown } | null = null

    // Retry loop: on 42703 (undefined column), remove the offending column and retry
    for (let attempt = 0; attempt < optionalFields.length + 1; attempt++) {
      // Overlap semantics (start_time <= windowEnd AND end_time >= windowStart)
      // so a multi-day event — a trip or conference that began before the
      // viewed window — is still returned on the days it continues to cover.
      const { data, error } = await supabase
        .from('user_events')
        .select(fields.join(', '))
        .lte('start_time', endIso as never)
        .gte('end_time', startIso as never)
        .neq('status', 'canceled' as never)

      if (!error) {
        localRows = data as unknown as LocalUserEventRow[] | null
        localError = null
        break
      }

      if (error.code === '42703') {
        // Find which column is missing from the error message
        const missing = optionalFields.find(col => error.message?.includes(col))
        if (missing) {
          console.warn(`[unified/events] column user_events.${missing} missing, retrying without it`)
          supportedOptional.delete(missing)
          fields = [...baseFields, ...optionalFields.filter(f => supportedOptional.has(f))]
          continue
        }
      }

      localRows = data as unknown as LocalUserEventRow[] | null
      localError = error
      break
    }

    // Fetch personal events for users whose visibility is shared
    let sharedPersonalRows: LocalUserEventRow[] = []
    if (!localError && allowedUserIds.size > 0) {
      const { data: personalEvents, error: personalEventsError } = await supabase
        .from('user_events')
        .select(['user_id', ...fields].join(', '))
        .in('user_id', Array.from(allowedUserIds))
        .is('shared_calendar_id', null)
        .lte('start_time', endIso as never)
        .gte('end_time', startIso as never)
        .neq('status', 'canceled' as never)

      if (personalEvents && !personalEventsError) {
        sharedPersonalRows = personalEvents as unknown as LocalUserEventRow[]
      }
    }

    // Series with no end ("every year") store only their first occurrence, so
    // one that began before this window is not in the rows above. Load those
    // starting rows and add the occurrences that fall inside the window. Never
    // let this lookup take the calendar down with it.
    if (!localError && localRows) {
      try {
        const { data: seriesRoots, error: seriesError } = await supabase
          .from('user_events')
          .select([...fields, 'recurrence_rule'].join(', '))
          .eq('is_recurring', true as never)
          .not('recurrence_rule', 'is', null)
          .lte('start_time', endIso as never)
          .neq('status', 'canceled' as never)
        if (!seriesError && Array.isArray(seriesRoots)) {
          localRows = [
            ...localRows,
            ...projectOpenEndedSeriesRows({
              roots: seriesRoots as unknown as LocalUserEventRow[],
              windowStart: startIso,
              windowEnd: endIso,
              timezone: typeof settingsRow?.timezone === 'string' && settingsRow.timezone ? settingsRow.timezone : 'UTC',
            }),
          ]
        }
      } catch (seriesError) {
        console.warn('[unified/events] open-ended series merge skipped', seriesError)
      }
    }

    return { localRows, localError, supportedOptional, sharedPersonalRows }
    }

    const fetchExternal = async (provider: 'canvas' | 'google' | 'microsoft') => {
      // Canvas: filter by end_time (= due_at for assignments; = event end for calendar events).
      // Legacy canvas rows have start_time = unlock_at, which may precede the target month
      // by weeks or months, so start_time range filtering would miss them entirely.
      // end_time is always the authoritative display date for canvas events.
      // Google/Microsoft: use start_time but pad by 1 day to catch all-day events stored
      // as UTC midnight that would otherwise be missed by timezone-shifted query boundaries.
      const paddedStartIso = provider !== 'canvas'
        ? new Date(start.getTime() - 24 * 60 * 60 * 1000).toISOString()
        : startIso
      let query = supabase
        .from('external_events')
        .select('id, provider, title, description, location, start_time, end_time, all_day, status, source_type, external_event_id, external_calendar_id, source_metadata')
        .eq('user_id', userId as never)
        .eq('provider', provider as never)
        .eq('is_stale', false as never)
      if (provider === 'canvas') {
        // Canvas assignments/events display at their due date (end_time), which
        // is authoritative; legacy start_time (unlock_at) may precede it by weeks.
        query = query
          .gte('end_time' as never, startIso as never)
          .lte('end_time' as never, endIso as never)
      } else {
        // Google/Microsoft: overlap (start_time <= windowEnd AND end_time >=
        // windowStart) so multi-day events span every covered day. The padded
        // lower bound keeps UTC-midnight all-day events from slipping past the
        // timezone-shifted window edge.
        query = query
          .lte('start_time' as never, endIso as never)
          .gte('end_time' as never, paddedStartIso as never)
      }

      if (sourceTypeParam) {
        query = query.eq('source_type', sourceTypeParam as never)
      }

      if (calendarIds.length > 0) {
        query = query.in('external_calendar_id', calendarIds as never)
      }

      const { data, error } = await query

      if (error) {
        console.error(`[unified/events] ${provider} query failed`, error)
        return {
          error: NextResponse.json(
            { error: `Failed to query ${provider} events`, detail: error.message },
            { status: 500 }
          )
        }
      }

      return { data: (data ?? []) as unknown as ExternalEventRow[] }
    }


    const wantsCanvas = includePersonal && (sourceParam === 'canvas' || sourceParam === 'all')
    const wantsGoogle = includePersonal && (sourceParam === 'google' || sourceParam === 'all')
    const wantsMicrosoft = includePersonal && (sourceParam === 'microsoft' || sourceParam === 'all')

    // The heavy reads. None depends on another's result, so they run at once;
    // the loops below then process them in the same order as before, which
    // keeps de-dupe and response ordering unchanged.
    const [, colorContext, local, canvasResult, googleResult, microsoftResult] = await Promise.all([
      loadMemberIdentity(),
      buildEventColorContext(supabase, {
        viewerId: userId,
        sharedCalendarIds: visibleSharedCalendarIds,
        ownerIds: [userId, ...allowedUserIds],
      }),
      loadLocalRows(),
      wantsCanvas ? fetchExternal('canvas') : null,
      wantsGoogle ? fetchExternal('google') : null,
      wantsMicrosoft ? fetchExternal('microsoft') : null,
    ])

    if (local) {
    const { localRows, localError, supportedOptional, sharedPersonalRows } = local
    const conferenceLinkSupported = supportedOptional.has('conference_link')
    const conferenceTypeSupported = supportedOptional.has('conference_type')
    const conferenceIdSupported = supportedOptional.has('conference_id')
    const taskColumnsSupported = supportedOptional.has('kind') && supportedOptional.has('task_id')
    const sharedCalendarSupported = supportedOptional.has('shared_calendar_id')

    if (localError) {
      console.error('[unified/events] local query failed', localError)
      return NextResponse.json(
        { error: 'Failed to query local events', detail: localError.message },
        { status: 500 }
      )
    }

    const typedLocalRows = (localRows ?? []) as LocalUserEventRow[]

    // An event can also appear on shared calendars beyond its home. RLS has
    // already decided which of these rows may be seen; this only decides which
    // calendar each one is *shown under*, so a linked event answers to that
    // calendar's visibility toggle instead of being mistaken for a personal one.
    const linkedCalendarIdsByEvent = new Map<string, string[]>()
    if (typedLocalRows.length > 0) {
      const { data: linkRows } = await (supabase as any)
        .from('shared_calendar_events')
        .select('event_id, calendar_id')
        .in('event_id', Array.from(new Set(typedLocalRows.map((row) => row.series_root_id ?? row.id))))
      for (const link of (linkRows ?? []) as Array<{ event_id: string; calendar_id: string }>) {
        const existing = linkedCalendarIdsByEvent.get(link.event_id)
        if (existing) existing.push(link.calendar_id)
        else linkedCalendarIdsByEvent.set(link.event_id, [link.calendar_id])
      }
    }

    const visibleLocalRows = dedupeScheduleUploadCalendarCopies(typedLocalRows.filter((row) => {
      const sharedCalendarId = sharedCalendarSupported ? (row.shared_calendar_id ?? null) : null
      const linked = linkedCalendarIdsByEvent.get(row.series_root_id ?? row.id) ?? []
      // Shown when any calendar it appears on is visible — home or linked.
      if (linked.some((id) => visibleSharedCalendarIds.includes(id))) return true
      if (!sharedCalendarId) return includePersonal
      return visibleSharedCalendarIdSet.has(sharedCalendarId)
    }))

    for (const row of visibleLocalRows) {
      if (!includeScheduleUploads && row.source === 'schedule_upload_ai') continue
      const sharedCalendarId = sharedCalendarSupported ? (row.shared_calendar_id ?? null) : null
      const sharedCalendar = sharedCalendarId ? sharedCalendarById.get(sharedCalendarId) ?? null : null
      if (isRenderableHex(row.color)) explicitlyColoredEventIds.add(row.id)
      events.push({
        id: row.id,
          provider: 'local',
          source: row.source ?? null,
          title: row.title, // keep raw title; stripped after legacy-cleanup dedup below
          description: row.description ?? null,
          location: row.location ?? null,
          start_time: row.start_time,
          end_time: row.end_time,
          all_day: row.all_day ?? false,
          status: row.status,
          commitment_state: row.status,
          source_type: null,
          source_type_label: null,
          external_event_id: null,
          external_calendar_id: null,
          source_metadata: null,
          course_context_code: null,
          course_name: sharedCalendar?.name ?? null,
          color: colorContext.resolve({
            ownerId: row.user_id ?? userId,
            storedColor: row.color,
            title: row.title,
            sharedCalendarId,
            sharedCalendarColor: sharedCalendar?.color,
            fallbackKey: row.title,
          }),
          completion_state: row.status === 'completed' ? 'completed' : 'pending',
          submission_state: null,
          conference_link: conferenceLinkSupported ? row.conference_link ?? null : null,
          ...(conferenceTypeSupported ? { conference_type: row.conference_type ?? null } : {}),
          ...(conferenceIdSupported ? { conference_id: row.conference_id ?? null } : {}),
          kind: taskColumnsSupported ? (row.kind ?? 'event') : 'event',
          task_id: taskColumnsSupported ? (row.task_id ?? null) : null,
          shared_calendar_id: sharedCalendarId,
          shared_calendar_name: sharedCalendar?.name ?? null,
          shared_calendar_role: sharedCalendar?.role ?? null,
          is_read_only: sharedCalendar?.role === 'viewer',
        })
      }

      // Process shared personal events of other members/owners
      for (const row of sharedPersonalRows) {
        const creatorId = row.user_id
        if (!creatorId) continue
        const pMeta = profilesMap.get(creatorId)
        const initials = pMeta?.initials ?? getInitials(fallbackEmailMap.get(creatorId), null)
        const name = pMeta?.name ?? fallbackEmailMap.get(creatorId) ?? 'Shared User'

        for (const calendarId of personalShareCalendarIdsByUserId.get(creatorId) ?? []) {
          const sharedCalendar = sharedCalendarById.get(calendarId)
          if (!sharedCalendar) continue
          events.push({
            id: `shared-personal:${calendarId}:${row.id}`,
            provider: 'local',
            source: row.source ?? null,
            title: row.title,
            description: row.description ?? null,
            location: row.location ?? null,
            start_time: row.start_time,
            end_time: row.end_time,
            all_day: row.all_day ?? false,
            status: row.status,
            commitment_state: row.status,
            source_type: null,
            source_type_label: null,
            external_event_id: null,
            external_calendar_id: null,
            source_metadata: null,
            course_context_code: null,
            course_name: sharedCalendar.name,
            color: colorContext.resolve({
              ownerId: creatorId,
              storedColor: row.color,
              title: row.title,
              sharedCalendarId: calendarId,
              sharedCalendarColor: sharedCalendar.color,
              fallbackKey: row.title,
            }),
            completion_state: 'pending',
            submission_state: null,
            conference_link: conferenceLinkSupported ? (row.conference_link ?? null) : null,
            ...(conferenceTypeSupported ? { conference_type: row.conference_type ?? null } : {}),
            ...(conferenceIdSupported ? { conference_id: row.conference_id ?? null } : {}),
            kind: taskColumnsSupported ? (row.kind ?? 'event') : 'event',
            task_id: taskColumnsSupported ? (row.task_id ?? null) : null,
            shared_calendar_id: calendarId,
            shared_calendar_name: sharedCalendar.name,
            shared_calendar_role: sharedCalendar.role,
            is_read_only: true,
            is_shared_personal: true,
            creator_initials: initials,
            creator_name: name,
          })
        }
      }
    }

    if (canvasResult) {
      const result = canvasResult
      if ('error' in result) return result.error!
      for (const row of result.data) {
        externalCalendarIds.add(row.external_calendar_id)
        const sourceMetadata = calendarMetadata(row.source_metadata)
        const status = row.status ?? 'active'
        const normalizedTimes = normalizeAssignmentTimes(row.source_type, row.start_time, row.end_time, sourceMetadata)
      events.push({
        id: row.id,
        provider: 'canvas',
        title: stripProviderPrefix(row.title),
        description: row.description,
        location: row.location,
        start_time: normalizedTimes.start_time,
          end_time: normalizedTimes.end_time,
          all_day: row.all_day,
          status,
          commitment_state: null,
          source_type: row.source_type,
          source_type_label: normalizeSourceType(row.source_type),
          external_event_id: row.external_event_id,
          external_calendar_id: row.external_calendar_id,
          source_metadata: sourceMetadata,
          course_context_code: pickCourseContext(sourceMetadata, row.external_calendar_id),
          course_name: null,
          color: colorContext.resolve({
            ownerId: userId,
            courseKey: pickCourseContext(sourceMetadata, row.external_calendar_id),
            title: row.title,
            fallbackKey: pickCourseContext(sourceMetadata, row.external_calendar_id) ?? row.external_calendar_id ?? 'canvas',
          }),
          completion_state: status === 'completed' ? 'completed' : 'pending',
        submission_state: normalizeSubmissionState(sourceMetadata),
        conference_link: null,
      })
      }
    }

    if (googleResult) {
      const result = googleResult
      if ('error' in result) return result.error!
      for (const row of result.data) {
        externalCalendarIds.add(row.external_calendar_id)
        const sourceMetadata = calendarMetadata(row.source_metadata)
        const status = row.status ?? 'active'
        const normalizedTimes = normalizeAssignmentTimes(row.source_type, row.start_time, row.end_time, sourceMetadata)
        const conferenceLink = (sourceMetadata?.conferenceLink as string) ?? null
        events.push({
          id: row.id,
          provider: 'google',
          title: stripProviderPrefix(row.title),
          description: row.description,
          location: row.location,
          start_time: normalizedTimes.start_time,
          end_time: normalizedTimes.end_time,
          all_day: row.all_day,
          status,
          commitment_state: null,
          source_type: row.source_type,
          source_type_label: normalizeSourceType(row.source_type),
          external_event_id: row.external_event_id,
          external_calendar_id: row.external_calendar_id,
          source_metadata: sourceMetadata,
          course_context_code: pickCourseContext(sourceMetadata, row.external_calendar_id),
          course_name: null,
          color: colorContext.resolve({
            ownerId: userId,
            courseKey: pickCourseContext(sourceMetadata, row.external_calendar_id),
            title: row.title,
            fallbackKey: pickCourseContext(sourceMetadata, row.external_calendar_id) ?? row.external_calendar_id ?? 'google',
          }),
          completion_state: status === 'completed' ? 'completed' : 'pending',
          submission_state: normalizeSubmissionState(sourceMetadata),
          conference_link: conferenceLink,
        })
      }
    }

    if (microsoftResult) {
      const result = microsoftResult
      if ('error' in result) return result.error!
      for (const row of result.data) {
        externalCalendarIds.add(row.external_calendar_id)
        const sourceMetadata = calendarMetadata(row.source_metadata)
        const status = row.status ?? 'active'
        const normalizedTimes = normalizeAssignmentTimes(row.source_type, row.start_time, row.end_time, sourceMetadata)
        const conferenceLink = (sourceMetadata?.conferenceLink as string) ?? null
        events.push({
          id: row.id,
          provider: 'microsoft',
          title: stripProviderPrefix(row.title),
          description: row.description,
          location: row.location,
          start_time: normalizedTimes.start_time,
          end_time: normalizedTimes.end_time,
          all_day: row.all_day,
          status,
          commitment_state: null,
          source_type: row.source_type,
          source_type_label: normalizeSourceType(row.source_type),
          external_event_id: row.external_event_id,
          external_calendar_id: row.external_calendar_id,
          source_metadata: sourceMetadata,
          course_context_code: pickCourseContext(sourceMetadata, row.external_calendar_id),
          course_name: null,
          color: colorContext.resolve({
            ownerId: userId,
            courseKey: pickCourseContext(sourceMetadata, row.external_calendar_id),
            title: row.title,
            fallbackKey: pickCourseContext(sourceMetadata, row.external_calendar_id) ?? row.external_calendar_id ?? 'microsoft',
          }),
          completion_state: status === 'completed' ? 'completed' : 'pending',
          submission_state: normalizeSubmissionState(sourceMetadata),
          conference_link: conferenceLink,
        })
      }
    }

    // Detect if the user already has synced holiday events from an external
    // calendar (Google "Holidays in ..." or Microsoft injected holidays).
    // If so, skip the public holiday API fetch to avoid duplicates — the synced
    // calendar is the authoritative source.
    const hasSyncedHolidayCalendar = events.some(
      (e) =>
        e.provider !== 'local' &&
        ((e.external_calendar_id ?? '').toLowerCase().includes('holiday') ||
          (e.title ?? '').toLowerCase().includes('holiday'))
    )

    if (includePublicHolidays && !hasSyncedHolidayCalendar && (sourceParam === 'google' || sourceParam === 'all')) {
      try {
        const holidays = await fetchPublicHolidayEvents({
          startIso,
          endIso,
          calendarId: publicHolidayCalendarId,
        })

        // Collect existing event titles (normalized) to skip duplicates.
        // Use title-only matching (no date) because timezone differences can
        // shift all-day holiday dates by ±1 day between providers.
        const existingTitles = new Set<string>()
        for (const e of events) {
          if (e.provider === 'local') continue
          existingTitles.add(normalizeHolidayTitle(e.title))
        }

        for (const holiday of holidays.events) {
          const holidayTitle = normalizeHolidayTitle(holiday.title)
          if (existingTitles.has(holidayTitle)) continue

          events.push({
            id: holiday.id,
            provider: 'google',
            title: holiday.title,
            description: holiday.description,
            location: holiday.location,
            start_time: holiday.start_time,
            end_time: holiday.end_time,
            all_day: holiday.all_day,
            status: holiday.status,
            commitment_state: null,
            source_type: holiday.source_type,
            source_type_label: holiday.source_type_label,
            external_event_id: holiday.external_event_id,
            external_calendar_id: holiday.external_calendar_id,
            source_metadata: holiday.source_metadata,
            course_context_code: null,
            course_name: 'Public Holidays',
            color: '#b45309',
            completion_state: 'pending',
            submission_state: null,
            conference_link: null,
          })
        }
      } catch (publicCalendarError) {
        console.warn('[unified/events] public holiday merge skipped', publicCalendarError)
      }
    }

    // Birthdays: the owner's own, contacts who share theirs, and dates typed
    // onto an address-book contact. Generated for this window rather than stored,
    // so a corrected date never leaves a stale copy behind (see birthdayEvents).
    try {
      const people = await loadBirthdayPeople(supabase as never, userId, settingsRow)
      for (const occurrence of birthdayOccurrences(people, startIso, endIso)) {
        events.push({
          id: occurrence.id,
          provider: 'local',
          title: occurrence.title,
          description: null,
          location: null,
          start_time: occurrence.start_time,
          end_time: occurrence.end_time,
          all_day: true,
          status: 'confirmed',
          commitment_state: null,
          source_type: 'event',
          source_type_label: 'event',
          external_event_id: null,
          external_calendar_id: null,
          source_metadata: { kind: 'birthday', self: Boolean(occurrence.person.self) },
          course_context_code: null,
          course_name: 'Birthdays',
          color: '#db2777',
          completion_state: 'pending',
          submission_state: null,
          conference_link: null,
          is_read_only: true,
        })
      }
    } catch (birthdayError) {
      console.warn('[unified/events] birthday merge skipped', birthdayError)
    }

    // The mirror-link lookup needs only the ids gathered so far, so it starts
    // now and overlaps the calendar-name query instead of waiting behind it.
    // (PostgREST builders send nothing until awaited; startQuery kicks it off.)
    // Generated occurrences of a series with no end are not stored rows, so they have no links of their own.
    const localIds = sourceParam === 'all'
      ? events.filter((e) => e.provider === 'local' && !parseSeriesOccurrenceId(e.id)).map((e) => e.id)
      : []
    const externalIds = sourceParam === 'all' ? events.filter((e) => e.provider !== 'local').map((e) => e.id) : []
    const linksPromise = localIds.length > 0 && externalIds.length > 0
      ? startQuery(
          supabase
            .from('event_links')
            .select('user_event_id, external_event_id, link_type')
            .in('user_event_id', localIds as never)
            .in('external_event_id', externalIds as never),
        )
      : null

    if (externalCalendarIds.size > 0) {
      // Backward-compat: canvas.ts previously stored external_id as the bare numeric course id
      // (e.g. "192084") while events use context_code format "course_192084". Include both
      // forms in the query so pre-fix rows are still matched during the lookup below.
      const numericFallbacks = Array.from(externalCalendarIds)
        .filter(id => id.startsWith('course_') && /^\d+$/.test(id.slice(7)))
        .map(id => id.slice(7))
      const allCalendarQueryIds = Array.from(new Set([...Array.from(externalCalendarIds), ...numericFallbacks]))

      const { data: calendars, error: calendarsError } = await supabase
        .from('external_calendars')
        .select('external_id, context_code, name')
        .eq('user_id', userId as never)
        .in('external_id', allCalendarQueryIds as never)

      if (calendarsError) {
        console.error('[unified/events] external_calendars query failed', calendarsError)
        return NextResponse.json(
          { error: 'Failed to query external calendars', detail: calendarsError.message },
          { status: 500 }
        )
      }

      const calendarById = new Map<string, ExternalCalendarRow>()
      for (const calendar of ((calendars ?? []) as unknown as ExternalCalendarRow[])) {
        calendarById.set(calendar.external_id, calendar)
        // Also index as course_<id> so events using context_code format can find numeric rows
        if (/^\d+$/.test(calendar.external_id)) {
          calendarById.set(`course_${calendar.external_id}`, calendar)
        }
      }

      for (const event of events) {
        if (!event.external_calendar_id) continue
        const calendar = calendarById.get(event.external_calendar_id)
        if (!calendar) continue
        if (!event.course_context_code && calendar.context_code) event.course_context_code = calendar.context_code
        event.course_name = calendar.name
        // The enrichment pass is the first point at which a provider event's
        // course code is known, so re-resolve rather than hashing the code
        // directly — that is what lets a pinned course colour apply here too.
        if (!event.color && event.course_context_code) {
          event.color = colorContext.resolve({
            ownerId: userId,
            courseKey: event.course_context_code,
            title: event.title,
            fallbackKey: event.course_context_code,
          })
        }
      }
    }

    if (semesterMode) {
      // Group visually by course. This used to overwrite every event's colour
      // unconditionally, including one somebody had deliberately chosen; now it
      // goes through the same chain, so an explicit or pinned colour survives
      // and only the ungrouped events get a derived one.
      for (const event of events) {
        if (explicitlyColoredEventIds.has(event.id)) continue
        const groupingKey = event.course_context_code ?? event.external_calendar_id ?? event.provider
        event.color = colorContext.resolve({
          ownerId: userId,
          courseKey: event.course_context_code,
          title: event.title,
          sharedCalendarId: event.shared_calendar_id,
          fallbackKey: groupingKey,
        })
      }
    }

    // Canonical read de-dupe:
    // 1) In source=all, hide local events already linked to external source/mirror rows.
    // 2) Collapse duplicate external rows by provider+calendar+external_event identity.
    let dedupedEvents = events

    if (sourceParam === 'all') {
      if (linksPromise) {
        const { data: links, error: linksError } = await linksPromise

        if (!linksError) {
          const ownedLinks = ((links ?? []) as unknown as EventLinkRow[])
            .filter((l) => l.link_type === 'source' || l.link_type === 'mirror')
          const linkedLocalIds = new Set(ownedLinks.map((l) => l.user_event_id))
          // Map the surviving external mirror back to the ScholarCal event that
          // owns it, so the UI can open the full editor (participants, reminders,
          // conferencing) instead of the read-only external-event dialog.
          const localMeetings = new Map(dedupedEvents
            .filter(e => e.provider === 'local' && e.conference_link)
            .map(e => [e.id, e]))
          const externalToLocal = new Map(ownedLinks.map((l) => [l.external_event_id, l.user_event_id]))

          dedupedEvents = dedupedEvents
            .filter((event) => !(event.provider === 'local' && linkedLocalIds.has(event.id)))
            .map((event) => {
              const ownedId = event.provider !== 'local' ? externalToLocal.get(event.id) : undefined
              if (!ownedId) return event
              const local = localMeetings.get(ownedId)
              return {
                ...event, owned_user_event_id: ownedId, is_read_only: false,
                ...(local ? {
                  conference_link: local.conference_link,
                  conference_type: local.conference_type,
                  conference_id: local.conference_id,
                } : {}),
              }
            })
        }
      }
    }

    const seenExternalIdentity = new Set<string>()
    dedupedEvents = dedupedEvents.filter((event) => {
      if (event.provider === 'local') return true
      if (!event.external_calendar_id || !event.external_event_id) return true

      const key = `${event.provider}|${event.external_calendar_id}|${event.external_event_id}`
      if (seenExternalIdentity.has(key)) return false
      seenExternalIdentity.add(key)
      return true
    })

    // A historical concurrent-subscription race could insert the same iCal
    // row twice before one request claimed the unique feed UID link.
    dedupedEvents = dedupeIcalSubscriptionEvents(dedupedEvents)

    // Cross-provider holiday dedup: the same holiday arrives from multiple
    // synced calendars (Google "Holidays in US" + Microsoft "United States
    // holidays") with title variants and ±1-day all-day timezone skew.
    // dedupeHolidays anchors on signal-bearing holiday events and drops
    // matching duplicates without touching unrelated all-day events.
    if (sourceParam === 'all') {
      dedupedEvents = dedupeHolidays(dedupedEvents)
    }

    // Legacy cleanup: hide old local "[Canvas] ..." shadow rows when corresponding
    // external Canvas entries exist on the same day with matching normalized title.
    if (sourceParam === 'all') {
      const externalTitleDay = new Set(
        dedupedEvents
          .filter((e) => e.provider === 'canvas')
          .map((e) => `${normalizeLegacyCanvasTitle(e.title)}|${e.start_time.slice(0, 10)}`)
      )

      dedupedEvents = dedupedEvents.filter((event) => {
        if (event.provider !== 'local') return true
        if (!/^\[canvas\]/i.test(event.title)) return true
        const key = `${normalizeLegacyCanvasTitle(event.title)}|${event.start_time.slice(0, 10)}`
        return !externalTitleDay.has(key)
      })
    }

    // Canvas API + iCal import/subscription de-dupe:
    // if a local iCal event matches a Canvas event on title+day, prefer Canvas (richer metadata).
    if (sourceParam === 'all') {
      const canvasTitleDay = new Set(
        dedupedEvents
          .filter((e) => e.provider === 'canvas')
          .map((e) => `${normalizeComparableTitle(e.title)}|${e.start_time.slice(0, 10)}`)
      )

      dedupedEvents = dedupedEvents.filter((event) => {
        if (event.provider !== 'local') return true
        if (!isIcalLocalSource(event.source)) return true
        const key = `${normalizeComparableTitle(event.title)}|${event.start_time.slice(0, 10)}`
        return !canvasTitleDay.has(key)
      })
    }

    // Strip any provider prefixes from titles now that legacy-cleanup dedup is done.
    for (const event of dedupedEvents) {
      event.title = stripProviderPrefix(event.title)
    }

    // Inject virtual events for open agent negotiations
    if (includePersonal) {
      try {
        if (agentProfileId) {
          // Two directions:
          //  - outgoing (I'm the initiator): a purple "negotiating" block while I
          //    wait on the other party.
          //  - incoming (I'm the responder): an amber "meeting request" block for
          //    a proposal I need to accept/decline, carrying the message id so the
          //    calendar can act on it.
          const [{ data: outgoing }, { data: incoming }] = await Promise.all([
            supabase
              .from('agent_negotiations')
              .select('id, conversation_id, subject')
              .eq('initiator_agent_id', agentProfileId)
              .eq('status', 'open'),
            supabase
              .from('agent_negotiations')
              .select('id, conversation_id, subject')
              .eq('responder_agent_id', agentProfileId)
              .eq('status', 'open'),
          ])

          const negotiations = [
            ...((outgoing ?? []).map((n) => ({ ...n, role: 'initiator' as const }))),
            ...((incoming ?? []).map((n) => ({ ...n, role: 'responder' as const }))),
          ]

          // One proposal lookup per negotiation, all in flight together.
          const proposals = await Promise.all(negotiations.map((neg) => supabase
            .from('agent_messages')
            .select('id, payload')
            .eq('conversation_id', neg.conversation_id)
            .eq('message_type', 'meeting_proposal')
            .order('created_at', { ascending: true })
            .limit(1)))

          for (const [index, neg] of negotiations.entries()) {
            const msgs = proposals[index]?.data as Array<{ id: string; payload: unknown }> | null | undefined
            const message = msgs?.[0]
            const payload = message?.payload as Record<string, unknown> | undefined
            const proposedTimes = payload?.proposedTimes as Array<{ start: string; end: string }> | undefined
            const firstSlot = proposedTimes?.[0]
            if (!firstSlot) continue

            const slotStart = new Date(firstSlot.start)
            const slotEnd = new Date(firstSlot.end)
            if (slotStart.getTime() > end.getTime() || slotEnd.getTime() < start.getTime()) continue

            const isIncoming = neg.role === 'responder'
            dedupedEvents.push({
              id: isIncoming ? `neg-in-${neg.id}` : `neg-${neg.id}`,
              provider: 'local',
              title: isIncoming ? `Meeting request: ${neg.subject ?? 'Untitled'}` : (neg.subject ?? 'Negotiating...'),
              description: null,
              location: null,
              start_time: firstSlot.start,
              end_time: firstSlot.end,
              all_day: false,
              status: isIncoming ? 'proposed' : 'negotiating',
              commitment_state: null,
              source_type: null,
              source_type_label: null,
              external_event_id: null,
              external_calendar_id: null,
              source_metadata: isIncoming
                ? { kind: 'meeting_proposal', role: 'responder', message_id: message?.id ?? null, conversation_id: neg.conversation_id }
                : { kind: 'meeting_proposal', role: 'initiator', conversation_id: neg.conversation_id },
              course_context_code: null,
              course_name: null,
              // amber = action needed (incoming); purple = waiting (outgoing)
              color: isIncoming ? '#F59E0B' : '#8B5CF6',
              completion_state: 'pending',
              submission_state: null,
              conference_link: null,
              is_read_only: true,
            })
          }
        }
      } catch (negErr) {
        // Best-effort: don't break event loading if negotiation injection fails
        console.warn('[unified/events] negotiation injection failed:', negErr)
      }
    }

    // Final server-side boundary: no provider added above (or in the future)
    // may leak a personal event into an explicit shared-only projection.
    dedupedEvents = dedupedEvents.filter((event) => eventBelongsToCalendarProjection(event, {
      includePersonal,
      includePublicHolidays,
      visibleSharedCalendarIds: visibleSharedCalendarIdSet,
    }))

    // Parse each start once; parsing inside the comparator cost ~2·n·log n Dates.
    const startMs = new Map(dedupedEvents.map((event) => [event, new Date(event.start_time).getTime()]))
    dedupedEvents.sort((a, b) => (startMs.get(a) as number) - (startMs.get(b) as number))

    // Diagnostic: log event counts per provider (remove after debugging)
    const providerCounts: Record<string, number> = {}
    for (const e of dedupedEvents) providerCounts[e.provider] = (providerCounts[e.provider] ?? 0) + 1
    const returnedLocal = dedupedEvents.filter((event) => event.provider === 'local')
    const calendarProjection = {
      include_personal: includePersonal,
      include_schedule_uploads: includeScheduleUploads,
      requested_shared_count: sharedCalendarIds.length,
      visible_shared_count: visibleSharedCalendarIds.length,
      returned_personal_local: returnedLocal.filter((event) => !event.shared_calendar_id).length,
      returned_shared_local: returnedLocal.filter((event) => Boolean(event.shared_calendar_id)).length,
      returned_schedule_uploads: returnedLocal.filter((event) => event.source === 'schedule_upload_ai').length,
      returned_personal_external: dedupedEvents.filter((event) => (
        event.provider !== 'local' && event.source_metadata?.kind !== 'public_holiday'
      )).length,
      returned_public_holidays: dedupedEvents.filter((event) => (
        event.source_metadata?.kind === 'public_holiday'
      )).length,
    }
    console.log(`[unified/events] range=${startIso.slice(0,10)}..${endIso.slice(0,10)} source=${sourceParam} total=${dedupedEvents.length} by_provider=${JSON.stringify(providerCounts)} calendar_projection=${JSON.stringify(calendarProjection)}`)

    const response: { events: UnifiedEvent[]; weekly_workload?: WeeklyWorkloadSummary[] } = { events: dedupedEvents }
    if (includeWorkload || semesterMode) {
      response.weekly_workload = computeWeeklyWorkload(dedupedEvents)
    }

    return NextResponse.json(response)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown unified events error'
    console.error('[unified/events] unhandled error', error)

    return NextResponse.json(
      {
        error: 'Failed to fetch unified events',
        detail: process.env.NODE_ENV !== 'production' ? message : undefined,
      },
      { status: 500 }
    )
  }
}
