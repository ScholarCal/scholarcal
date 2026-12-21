/**
 * PROTECTED SURFACE — do not make Calendly failures look like free time.
 * Invariant: busy reads and rotating credential refreshes fail closed without
 * mirroring Calendly bookings into event rows.
 * Governing requirement(s): PRV-004, AVL-009 (docs/spec/calendar-scheduling.md)
 * Regression tests: lib/integrations/calendly.test.ts,
 * lib/scheduling/liveAvailability.test.ts,
 * app/api/assistant/workflow/[id]/route.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11 — amend the
 * requirement, update acceptance-matrix.md, then capabilities.yaml.
 *
 * Calendly integration — free/busy only.
 *
 * ScholarCal complements Calendly rather than replacing it: if someone already
 * takes bookings through Calendly, ScholarCal must not propose a time that
 * Calendly has already sold.
 *
 * ## Why this is read-only
 *
 * Calendly's API v2 has no endpoint that writes an arbitrary event or busy
 * block into an account. (The Scheduling API's create-invitee books someone onto
 * an existing event type at an already-available time — it cannot block time.)
 * So the two directions are achieved differently:
 *
 *   Calendly -> ScholarCal   this file: read busy times, feed them into
 *                            availability so we never double-book.
 *
 *   ScholarCal -> Calendly   NOT an API call. ScholarCal already writes events
 *                            to the user's Google/Microsoft calendar, and
 *                            Calendly checks that same calendar for conflicts.
 *                            The block propagates through the shared calendar.
 *                            `calendlyConflictCheckGuidance` explains the one
 *                            setting this depends on.
 *
 * ## The 7-day cap
 *
 * `/user_busy_times` rejects any range longer than 7 days, so a 14-day
 * scheduling horizon must be requested as chunks. That is the main thing this
 * module exists to get right — see `splitIntoApiWindows`.
 *
 * Busy times returned already merge Calendly's own bookings with the user's
 * connected calendars that are marked "Check for Conflicts", so a single call
 * covers both.
 */

const CALENDLY_API = 'https://api.calendly.com'

/** Calendly rejects ranges longer than this. Not configurable on their side. */
export const MAX_WINDOW_DAYS = 7
const MAX_WINDOW_MS = MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000

export type CalendlyConnection = {
  accessToken: string
  /** Calendly user URI, e.g. https://api.calendly.com/users/ABC123 */
  userUri: string
}

export type CalendlyBusySpan = {
  calendarId: string
  start: string
  end: string
  /** Calendly distinguishes its own bookings from external calendar blocks. */
  kind: 'calendly' | 'external'
  title?: string
}

type RawBusyTime = {
  type?: string
  start_time?: string
  end_time?: string
  event?: { uri?: string; name?: string } | null
}

/**
 * Split a requested range into windows the API will accept.
 *
 * Also clamps the start to now: Calendly rejects start times in the past, which
 * would otherwise fail the whole request whenever a caller passes a window that
 * began earlier today.
 */
export function splitIntoApiWindows(
  start: Date,
  end: Date,
  now: Date = new Date(),
): Array<{ start: Date; end: Date }> {
  const from = new Date(Math.max(start.getTime(), now.getTime() + 1000))
  if (!(end.getTime() > from.getTime())) return []

  const windows: Array<{ start: Date; end: Date }> = []
  let cursor = from.getTime()
  const limit = end.getTime()

  while (cursor < limit) {
    const next = Math.min(cursor + MAX_WINDOW_MS, limit)
    windows.push({ start: new Date(cursor), end: new Date(next) })
    cursor = next
  }
  return windows
}

function isBusySpanUsable(raw: RawBusyTime): boolean {
  if (!raw.start_time || !raw.end_time) return false
  const s = new Date(raw.start_time).getTime()
  const e = new Date(raw.end_time).getTime()
  return Number.isFinite(s) && Number.isFinite(e) && e > s
}

export function mapBusyTime(raw: RawBusyTime): CalendlyBusySpan | null {
  if (!isBusySpanUsable(raw)) return null
  // Calendly reports its own bookings as "calendly" and blocks pulled from a
  // connected calendar as "external". Both consume time; we keep the
  // distinction only so the UI can explain where a conflict came from.
  const kind = raw.type === 'calendly' ? 'calendly' : 'external'
  return {
    calendarId: 'calendly',
    start: new Date(raw.start_time as string).toISOString(),
    end: new Date(raw.end_time as string).toISOString(),
    kind,
    title: raw.event?.name ?? undefined,
  }
}

async function apiGet(
  connection: CalendlyConnection,
  path: string,
  params: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const url = new URL(`${CALENDLY_API}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const response = await fetchImpl(url.toString(), {
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      'Content-Type': 'application/json',
    },
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Calendly ${path} failed (${response.status}): ${body.slice(0, 300)}`)
  }
  return response.json()
}

/**
 * Busy spans for a window of any length, transparently chunked to satisfy the
 * 7-day cap. Windows are fetched sequentially rather than in parallel — Calendly
 * rate-limits aggressively and a 14-day horizon is only two requests.
 */
export async function queryCalendlyFreeBusy(
  connection: CalendlyConnection,
  window: { start: Date; end: Date },
  options: { now?: Date; fetchImpl?: typeof fetch } = {},
): Promise<CalendlyBusySpan[]> {
  const fetchImpl = options.fetchImpl ?? fetch
  const windows = splitIntoApiWindows(window.start, window.end, options.now)
  if (windows.length === 0) return []

  const spans: CalendlyBusySpan[] = []
  for (const w of windows) {
    const payload = (await apiGet(
      connection,
      '/user_busy_times',
      {
        user: connection.userUri,
        start_time: w.start.toISOString(),
        end_time: w.end.toISOString(),
      },
      fetchImpl,
    )) as { collection?: RawBusyTime[] }

    for (const raw of payload.collection ?? []) {
      const span = mapBusyTime(raw)
      if (span) spans.push(span)
    }
  }

  return dedupeSpans(spans)
}

/**
 * Chunk boundaries can return the same block twice when an event straddles
 * them, so identical spans are collapsed.
 */
export function dedupeSpans(spans: CalendlyBusySpan[]): CalendlyBusySpan[] {
  const seen = new Set<string>()
  const out: CalendlyBusySpan[] = []
  for (const span of spans) {
    const key = `${span.start}|${span.end}|${span.kind}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(span)
  }
  return out.sort((a, b) => a.start.localeCompare(b.start))
}

/** The current user's Calendly URI, needed for every busy-times call. */
export async function getCalendlyUserUri(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(`${CALENDLY_API}/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    throw new Error(`Calendly /users/me failed (${response.status})`)
  }
  const payload = (await response.json()) as { resource?: { uri?: string } }
  const uri = payload.resource?.uri
  if (!uri) throw new Error('Calendly /users/me returned no user URI')
  return uri
}

/**
 * Surfaced in the UI after connecting.
 *
 * The ScholarCal -> Calendly direction has no API call behind it; it works
 * because both tools read the same underlying calendar. That silently breaks if
 * the user has not enabled conflict checking on it in Calendly, and the failure
 * mode is double-booking — so it has to be stated rather than assumed.
 */
export const calendlyConflictCheckGuidance =
  'ScholarCal reads your Calendly busy times so it never proposes a slot you have already sold. ' +
  'For the reverse direction, make sure the calendar ScholarCal writes to is enabled under ' +
  '"Check for conflicts" in Calendly — that is what stops Calendly offering time ScholarCal has booked. ' +
  'Calendly ignores events marked Free, so ScholarCal writes scheduled work as Busy.'

/* ---------------------------------------------------------------------------
 * Connection persistence + OAuth token lifecycle
 * ------------------------------------------------------------------------ */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'

const CALENDLY_AUTH = 'https://auth.calendly.com'

/**
 * The generated Database type does not satisfy supabase-js's schema constraint
 * for write builders in this package (lib/integrations/caldav.ts and
 * src/lib/db.ts hit the same thing), so `.update()` degrades its parameter to
 * `never`. Declaring the payload as the generated Update type keeps real
 * checking on the shape, and the cast is confined to handing it to the builder.
 */
type IntegrationPatch = Database['public']['Tables']['calendar_integrations']['Update']

export type CalendlyStoredConnection = CalendlyConnection & {
  id: string
  refreshToken: string | null
  tokenExpiresAt: string | null
}

export function calendlyAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
  })
  return `${CALENDLY_AUTH}/oauth/authorize?${params.toString()}`
}

type TokenResponse = {
  access_token: string
  refresh_token?: string
  expires_in?: number
  owner?: string
}

export async function exchangeCalendlyCode(
  params: { code: string; clientId: string; clientSecret: string; redirectUri: string },
  fetchImpl: typeof fetch = fetch,
): Promise<TokenResponse> {
  const response = await fetchImpl(`${CALENDLY_AUTH}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: params.clientId,
      client_secret: params.clientSecret,
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Calendly token exchange failed (${response.status}): ${body.slice(0, 300)}`)
  }
  return (await response.json()) as TokenResponse
}

export async function getCalendlyConnection(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<CalendlyStoredConnection | null> {
  const { data, error } = await supabase
    .from('calendar_integrations')
    .select('id, access_token, refresh_token, token_expires_at, sync_cursor')
    .eq('user_id', userId)
    .eq('provider', 'calendly')
    .in('status', ['active', 'expired'])
    .maybeSingle()

  if (error) {
    throw new Error(`Calendly connection lookup failed: ${integrationErrorMessage(error)}`)
  }
  if (!data) return null

  const row = data as {
    id: string
    access_token: string | null
    refresh_token: string | null
    token_expires_at: string | null
    sync_cursor: string | null
  }
  if (
    !row.access_token
    || !row.sync_cursor
    || !/^https:\/\/api\.calendly\.com\/users\/[^/]+$/.test(row.sync_cursor)
  ) {
    throw new Error('Calendly connection is incomplete')
  }

  return {
    id: row.id,
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    tokenExpiresAt: row.token_expires_at,
    // The Calendly user URI never changes for an account, so it rides along in
    // sync_cursor rather than needing its own column.
    userUri: row.sync_cursor,
  }
}

export async function refreshCalendlyToken(
  supabase: SupabaseClient<Database>,
  connection: CalendlyStoredConnection,
  env: { clientId?: string; clientSecret?: string } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<CalendlyStoredConnection> {
  const clientId = env.clientId ?? process.env.CALENDLY_CLIENT_ID
  const clientSecret = env.clientSecret ?? process.env.CALENDLY_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('Calendly OAuth is not configured')
  if (!connection.refreshToken) throw new Error('Calendly connection has no refresh token')

  const response = await fetchImpl(`${CALENDLY_AUTH}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: connection.refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  })

  if (!response.ok) {
    if (response.status !== 400 && response.status !== 401) {
      // Rate limits and provider outages make this availability check fail,
      // but they do not prove authorization is invalid.
      throw new Error(`Calendly token refresh failed (${response.status})`)
    }

    // Mark expired so the UI can prompt a reconnect rather than silently
    // reporting the user as free forever. Guard on the single-use refresh
    // token so a slower failing worker cannot expire a row another worker has
    // already rotated successfully.
    const expiredPatch: IntegrationPatch = { status: 'expired' }
    const { error: expireError } = await supabase
      .from('calendar_integrations')
      .update(expiredPatch as never, { count: 'exact' })
      .eq('id', connection.id)
      .eq('refresh_token', connection.refreshToken)
    if (expireError) {
      throw new Error(
        `Calendly token refresh failed (${response.status}) and the reconnect state could not be persisted: ${integrationErrorMessage(expireError)}`,
      )
    }
    throw new Error(`Calendly token refresh failed (${response.status})`)
  }

  const token = (await response.json()) as TokenResponse
  if (!token.access_token) {
    throw new Error('Calendly token refresh returned no access token')
  }
  if (!token.refresh_token) {
    // Calendly refresh tokens are rotating and single-use. Reusing the old
    // token after a successful exchange would guarantee the next refresh
    // fails, so never persist that stale credential as if it remained valid.
    throw new Error('Calendly token refresh returned no rotated refresh token')
  }
  const expiresAt = token.expires_in
    ? new Date(Date.now() + token.expires_in * 1000).toISOString()
    : null

  const refreshedPatch: IntegrationPatch = {
    access_token: token.access_token,
    refresh_token: token.refresh_token,
    token_expires_at: expiresAt,
    status: 'active',
  }
  const { error: persistError, count: persistCount } = await supabase
    .from('calendar_integrations')
    .update(refreshedPatch as never, { count: 'exact' })
    .eq('id', connection.id)
    .eq('refresh_token', connection.refreshToken)
  if (persistError) {
    throw new Error(
      `Calendly refreshed credentials could not be persisted: ${integrationErrorMessage(persistError)}`,
    )
  }
  if (persistCount !== 1) {
    throw new Error('Calendly refreshed credentials lost a concurrent rotation race')
  }

  return {
    ...connection,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    tokenExpiresAt: expiresAt,
  }
}

const refreshInFlight = new Map<string, Promise<CalendlyStoredConnection>>()

/** Refreshes when the token is missing an expiry or is within 5 minutes of it. */
export async function ensureFreshToken(
  supabase: SupabaseClient<Database>,
  connection: CalendlyStoredConnection,
): Promise<CalendlyStoredConnection> {
  if (
    connection.tokenExpiresAt === null ||
    Date.now() > Date.parse(connection.tokenExpiresAt) - 5 * 60 * 1000
  ) {
    const existing = refreshInFlight.get(connection.id)
    if (existing) return existing

    const pending = refreshCalendlyToken(supabase, connection)
    const tracked = pending.finally(() => {
      if (refreshInFlight.get(connection.id) === tracked) {
        refreshInFlight.delete(connection.id)
      }
    })
    refreshInFlight.set(connection.id, tracked)
    return tracked
  }
  return connection
}
