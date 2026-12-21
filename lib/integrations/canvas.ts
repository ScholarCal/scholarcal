import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import { getCanvasOAuthConnection } from './canvasOAuth'
import { validateMcpServerUrl } from '@/lib/mcp/urlSafety'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/supabase'
import { retryWithBackoff } from '@/lib/utils/retry'
import {
  buildContentHash,
  type ExternalCalendarRecord,
  type NormalizedEvent,
} from '@/lib/integrations/types'

export type CanvasConnection = {
  id: string
  userId: string
  institutionBaseUrl: string
  accessToken: string
  credentialColumn?: 'access_token' | 'canvas_access_token'
  syncCursor: string | null
}

type CanvasCourse = {
  id: number
  name: string
}

type CanvasCalendarEvent = {
  id: number
  title: string
  description?: string | null
  location_name?: string | null
  start_at: string
  end_at: string
  all_day?: boolean
  context_name?: string | null
  context_code: string
  workflow_state?: string | null
  html_url?: string | null
}

type CanvasAssignment = {
  id: number
  course_id: number
  name: string
  description?: string | null
  due_at?: string | null
  unlock_at?: string | null
  lock_at?: string | null
  workflow_state?: string | null
  html_url?: string | null
  points_possible?: number | null
  submission_types?: string[] | null
}

function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null
  const stripped = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  return stripped.length > 0 ? stripped : null
}

function getNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null
  const parts = linkHeader.split(',').map((part) => part.trim())
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/)
    if (match?.[1]) return match[1]
  }
  return null
}

async function fetchJsonOnce<T>(url: string, accessToken: string): Promise<{ data: T; nextUrl: string | null }> {
  if (!validateMcpServerUrl(url).ok) throw new Error('CANVAS_URL_NOT_ALLOWED')
  const res = await fetch(url, {
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  })

  if (res.status === 401) {
    throw new Error('CANVAS_AUTH_EXPIRED')
  }
  if (!res.ok) {
    throw new Error(`CANVAS_API_ERROR:${res.status}`)
  }

  const data = (await res.json()) as T
  const nextUrl = getNextLink(res.headers.get('link'))
  if (nextUrl && new URL(nextUrl).origin !== new URL(url).origin) throw new Error('CANVAS_URL_NOT_ALLOWED')
  return { data, nextUrl }
}

async function fetchJson<T>(url: string, accessToken: string): Promise<{ data: T; nextUrl: string | null }> {
  return retryWithBackoff(() => fetchJsonOnce<T>(url, accessToken))
}

function formatDateOnly(date: Date): string {
  return date.toISOString().split('T')[0]
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export async function getCanvasConnection(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<CanvasConnection | null> {
  const baseQuery = calendarIntegrations(supabase)
    .select('id, user_id, canvas_domain, canvas_access_token, access_token, sync_cursor')
    .eq('user_id', userId)
    .eq('provider', 'canvas')

  // Prefer active-only rows when schema includes status.
  // Fallback for older schemas that may not have status column yet.
  let { data, error } = await baseQuery
    .eq('status', 'active')
    .maybeSingle()

  if (error && /status/i.test(error.message)) {
    const retry = await baseQuery.maybeSingle()
    data = retry.data
    error = retry.error
  }

  if (error || !data || !data.canvas_domain || !data.user_id) return null

  const oauth = data.access_token ? await getCanvasOAuthConnection(supabase, userId) : null
  if (data.access_token && (!oauth || oauth.domain !== data.canvas_domain)) return null
  const accessToken = oauth?.accessToken ?? data.canvas_access_token
  if (!accessToken) return null

  return {
    id: data.id,
    userId: data.user_id,
    institutionBaseUrl: `https://${data.canvas_domain}`,
    accessToken,
    credentialColumn: oauth ? 'access_token' : 'canvas_access_token',
    syncCursor: data.sync_cursor ?? null,
  }
}

export async function listCalendars(
  connection: CanvasConnection
): Promise<ExternalCalendarRecord[]> {
  const baseUrl = connection.institutionBaseUrl.replace(/\/$/, '')
  const initialUrl = `${baseUrl}/api/v1/courses?enrollment_state=active&per_page=50`

  const courses: CanvasCourse[] = []
  let nextUrl: string | null = initialUrl
  let pageCount = 0

  while (nextUrl && pageCount < 10) {
    const { data, nextUrl: newNext } = await fetchJson<CanvasCourse[]>(nextUrl, connection.accessToken)
    courses.push(...data)
    nextUrl = newNext
    pageCount += 1
  }

  const timestamp = new Date().toISOString()
  const records: ExternalCalendarRecord[] = courses.map((course) => ({
    id: crypto.randomUUID(),
    userId: connection.userId,
    connectionId: connection.id,
    externalId: `course_${course.id}`,
    contextCode: `course_${course.id}`,
    name: course.name,
    color: null,
    isPrimary: false,
    isReadOnly: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  }))

  records.push({
    id: crypto.randomUUID(),
    userId: connection.userId,
    connectionId: connection.id,
    externalId: 'user_self',
    contextCode: 'user_self',
    name: 'My Calendar',
    color: null,
    isPrimary: true,
    isReadOnly: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  })

  return records
}

export type CanvasFetchDiagnostics = {
  calendar_events?: {
    forbidden_course_ids?: number[]
    forbidden_context_codes?: string[]
  }
  assignments?: {
    forbidden_course_ids?: number[]
  }
}

export async function listEvents(
  connection: CanvasConnection,
  contextCodes: string[],
  window: { start: Date; end: Date },
  diagnostics?: CanvasFetchDiagnostics
): Promise<NormalizedEvent[]> {
  const baseUrl = connection.institutionBaseUrl.replace(/\/$/, '')
  const batches = chunkArray(contextCodes, 10)
  const results: NormalizedEvent[] = []

  const processBatch = async (batch: string[]): Promise<void> => {
    if (batch.length === 0) return

    const params = new URLSearchParams({
      type: 'event',
      start_date: formatDateOnly(window.start),
      end_date: formatDateOnly(window.end),
      per_page: '100',
    })
    for (const code of batch) {
      params.append('context_codes[]', code)
    }

    let nextUrl: string | null = `${baseUrl}/api/v1/calendar_events?${params.toString()}`
    let pageCount = 0

    try {
      while (nextUrl && pageCount < 20) {
        const { data, nextUrl: newNext } = await fetchJson<CanvasCalendarEvent[]>(
          nextUrl,
          connection.accessToken
        )

        for (const event of data) {
          const description = stripHtml(event.description)
          const startTime = new Date(event.start_at).toISOString()
          const endTime = new Date(event.end_at).toISOString()
          const status = event.workflow_state ?? 'active'
          const source_metadata = {
            context_code: event.context_code,
            html_url: event.html_url ?? undefined,
          }

          const isoTimestamp = new Date().toISOString()
          const normalized: NormalizedEvent = {
            provider: 'canvas',
            externalCalendarId: event.context_code,
            externalEventId: event.id.toString(),
            sourceType: 'event',
            title: event.title,
            description,
            location: event.location_name ?? null,
            startTime,
            endTime,
            allDay: event.all_day ?? false,
            timezone: event.context_name ?? 'UTC',
            status,
            sourceMetadata: source_metadata,
            contentHash: buildContentHash({
              title: event.title,
              startTime,
              endTime,
              status,
              sourceMetadata: source_metadata,
            }),
            lastSeenAt: isoTimestamp,
            isStale: false,
            userId: connection.userId,
            createdAt: isoTimestamp,
            updatedAt: isoTimestamp,
          }

          results.push(normalized)
        }

        nextUrl = newNext
        pageCount += 1
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown calendar_events fetch error'
      if (message.includes('CANVAS_API_ERROR:403')) {
        // Narrow down forbidden context(s) instead of discarding entire mixed batch.
        if (batch.length > 1) {
          const mid = Math.ceil(batch.length / 2)
          await processBatch(batch.slice(0, mid))
          await processBatch(batch.slice(mid))
          return
        }

        const blockedCode = batch[0]
        const blockedCourseId = blockedCode?.startsWith('course_')
          ? Number(blockedCode.slice('course_'.length))
          : null

        if (diagnostics) {
          const existingCourses = diagnostics.calendar_events?.forbidden_course_ids ?? []
          const existingCodes = diagnostics.calendar_events?.forbidden_context_codes ?? []
          diagnostics.calendar_events = {
            forbidden_course_ids: blockedCourseId && Number.isFinite(blockedCourseId)
              ? Array.from(new Set([...existingCourses, blockedCourseId]))
              : existingCourses,
            forbidden_context_codes: blockedCode
              ? Array.from(new Set([...existingCodes, blockedCode]))
              : existingCodes,
          }
        }

        // eslint-disable-next-line no-console
        console.warn('[canvas] calendar_events forbidden (403), skipping context', { blockedCode })
        return
      }

      throw error
    }
  }

  for (const batch of batches) {
    await processBatch(batch)
  }

  return results
}

export async function listAssignments(
  connection: CanvasConnection,
  courseIds: number[],
  window: { start: Date; end: Date },
  diagnostics?: CanvasFetchDiagnostics
): Promise<NormalizedEvent[]> {
  const baseUrl = connection.institutionBaseUrl.replace(/\/$/, '')
  const courseChunks = chunkArray(courseIds, 5)
  const results: NormalizedEvent[] = []

  for (const chunk of courseChunks) {
    const chunkResults = await Promise.allSettled(
      chunk.map(async (courseId) => {
        const params = new URLSearchParams({
          per_page: '100',
          order_by: 'due_at',
          override_assignment_dates: 'true',
        })
        params.append('include[]', 'submission')

        let nextUrl: string | null = `${baseUrl}/api/v1/courses/${courseId}/assignments?${params.toString()}`
        let pageCount = 0
        const allAssignments: CanvasAssignment[] = []

        while (nextUrl && pageCount < 20) {
          const { data, nextUrl: newNext } = await fetchJson<CanvasAssignment[]>(nextUrl, connection.accessToken)
          allAssignments.push(...data)
          nextUrl = newNext
          pageCount += 1
        }

        return allAssignments
          .filter((assignment) => assignment.due_at)
          .filter((assignment) => {
            const due = new Date(assignment.due_at as string)
            return due >= window.start && due <= window.end
          })
          .map((assignment) => {
            const dueAt = new Date(assignment.due_at as string)
            // Always anchor start_time to due_at so the assignment appears on its due date.
            // unlock_at is kept in source_metadata for reference but must not shift the
            // display date — the unified events route filters canvas by end_time range.
            //
            // A due_at at exactly 00:00:00 UTC is a date-only due (Canvas stores
            // "due Wednesday" with no time as UTC midnight). Rendered in any zone
            // west of UTC that shows as the previous evening (Tue 8 PM in US
            // Eastern) — the "a day early" bug. Anchor those at NOON UTC so the
            // calendar day is stable, and flag them all-day.
            const isDateOnlyDue =
              dueAt.getUTCHours() === 0 &&
              dueAt.getUTCMinutes() === 0 &&
              dueAt.getUTCSeconds() === 0
            const anchoredDue = isDateOnlyDue
              ? new Date(Date.UTC(dueAt.getUTCFullYear(), dueAt.getUTCMonth(), dueAt.getUTCDate(), 12, 0, 0))
              : dueAt
            const startTime = anchoredDue.toISOString()
            const endTime = anchoredDue.toISOString()
            const status = assignment.workflow_state ?? 'active'
            const source_metadata = {
              course_id: assignment.course_id,
              assignment_id: assignment.id,
              context_code: `course_${assignment.course_id}`,
              html_url: assignment.html_url ?? undefined,
              due_at: assignment.due_at ?? undefined,
              unlock_at: assignment.unlock_at ?? undefined,
              lock_at: assignment.lock_at ?? undefined,
              points_possible:
                assignment.points_possible === null ? undefined : assignment.points_possible,
              submission_types: assignment.submission_types ?? undefined,
            }

            const isoTimestamp = new Date().toISOString()
            const normalized: NormalizedEvent = {
              provider: 'canvas',
              externalCalendarId: `course_${assignment.course_id}`,
              externalEventId: `assignment_${assignment.id}`,
              sourceType: 'assignment',
              title: assignment.name,
              description: stripHtml(assignment.description),
              location: null,
              startTime,
              endTime,
              allDay: isDateOnlyDue,
              timezone: 'UTC',
              status,
              sourceMetadata: source_metadata,
              contentHash: buildContentHash({
                title: assignment.name,
                startTime,
                endTime,
                status,
                sourceMetadata: source_metadata,
              }),
              lastSeenAt: isoTimestamp,
              isStale: false,
              userId: connection.userId,
              createdAt: isoTimestamp,
              updatedAt: isoTimestamp,
            }

            return normalized
          })
      })
    )

    for (let i = 0; i < chunkResults.length; i += 1) {
      const result = chunkResults[i]
      const courseId = chunk[i]
      if (result.status === 'fulfilled') {
        results.push(...result.value)
        continue
      }

      const message = result.reason instanceof Error ? result.reason.message : String(result.reason)
      if (message.includes('CANVAS_API_ERROR:403')) {
        const existingCourses = diagnostics?.assignments?.forbidden_course_ids ?? []
        if (diagnostics) {
          diagnostics.assignments = {
            forbidden_course_ids: Array.from(new Set([...existingCourses, courseId])),
          }
        }

        // Degrade gracefully: one course may be inaccessible while others sync.
        // eslint-disable-next-line no-console
        console.warn('[canvas] assignments forbidden (403), skipping course', { courseId })
        continue
      }

      throw result.reason
    }
  }

  return results
}

export async function getProfile(accessToken: string, institutionBaseUrl: string) {
  const baseUrl = institutionBaseUrl.replace(/\/$/, '')
  const url = `${baseUrl}/api/v1/users/self/profile`
  const { data } = await fetchJson<Record<string, Json>>(url, accessToken)
  return data
}

export async function CanvasService(accessToken: string, institutionBaseUrl: string) {
  const baseUrl = institutionBaseUrl
  return {
    listEvents: async (startDate?: string, endDate?: string) => {
      const start = startDate ? new Date(startDate) : new Date()
      const end = endDate ? new Date(endDate) : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)
      const events = await listEvents(
        {
          id: 'route',
          userId: 'route',
          institutionBaseUrl: baseUrl,
          accessToken,
          syncCursor: null,
        },
        ['user_self'],
        { start, end }
      )
      return events
    },
    getProfile: async () => getProfile(accessToken, baseUrl),
  }
}
