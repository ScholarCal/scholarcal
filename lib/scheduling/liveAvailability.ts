import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { withGoogleAuthRetry } from '@/lib/integrations/googleAuthRetry'
import {
  getGoogleConnection,
  queryGoogleAvailability,
} from '@/lib/integrations/google'
import {
  ensureFreshToken as ensureFreshMicrosoftToken,
  getMicrosoftConnection,
  queryMicrosoftFreeBusy,
} from '@/lib/integrations/microsoft'
import {
  ensureFreshToken as ensureFreshCalDavToken,
  getCalDavConnection,
  queryCalDavFreeBusy,
} from '@/lib/integrations/caldav'
import {
  ensureFreshToken as ensureFreshCalendlyToken,
  getCalendlyConnection,
  queryCalendlyFreeBusy,
} from '@/lib/integrations/calendly'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import { resolveGoogleAgentAccess } from '@/lib/integrations/googleMcp/access'

export type AvailabilityProviderStatus = {
  provider: 'google' | 'microsoft' | 'caldav' | 'calendly'
  state: 'verified' | 'failed' | 'not_connected'
  checked_calendar_count: number
  checked_at: string
  error: string | null
}

export type AvailabilityConflict = {
  provider: 'google' | 'microsoft' | 'caldav' | 'calendly'
  calendar_id: string
  start: string
  end: string
  /** Present only for Calendly so the assistant can explain the source safely. */
  kind?: 'calendly' | 'external'
}

export type LiveAvailabilityResult = {
  verified: boolean
  available: boolean
  checked_at: string
  providers: AvailabilityProviderStatus[]
  conflicts: AvailabilityConflict[]
}

type AvailabilityCalendar = {
  connection_id: string
  external_id: string
  is_primary?: boolean | null
  sync_enabled?: boolean | null
  use_for_availability?: boolean | null
  calendar_integrations?: unknown
}

function integration(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return (value[0] ?? {}) as Record<string, unknown>
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

export function overlapsRequestedWindow(
  interval: { start: string; end: string },
  requested: { start: Date; end: Date },
): boolean {
  return new Date(interval.start) < requested.end && new Date(interval.end) > requested.start
}

export async function checkLiveAvailability(
  supabase: SupabaseClient<Database>,
  userId: string,
  window: { start: Date; end: Date },
): Promise<LiveAvailabilityResult> {
  const checkedAt = new Date().toISOString()
  const { data, error } = await (supabase as any)
    .from('external_calendars')
    .select('connection_id,external_id,is_primary,sync_enabled,use_for_availability,calendar_integrations!inner(provider,status)')
    .eq('user_id', userId)
    .eq('sync_enabled', true)
    .eq('use_for_availability', true)

  if (error) {
    return {
      verified: false,
      available: false,
      checked_at: checkedAt,
      providers: [{
        provider: 'google',
        state: 'failed',
        checked_calendar_count: 0,
        checked_at: checkedAt,
        error: `Availability calendars could not be loaded: ${integrationErrorMessage(error)}`,
      }],
      conflicts: [],
    }
  }

  const rows = (data ?? []) as AvailabilityCalendar[]
  const active = rows.filter((row) => integration(row.calendar_integrations).status === 'active')
  const googleRows = active.filter((row) => integration(row.calendar_integrations).provider === 'google')
  const microsoftRows = active.filter((row) => integration(row.calendar_integrations).provider === 'microsoft')
  const caldavRows = active.filter((row) => integration(row.calendar_integrations).provider === 'caldav')
  const providers: AvailabilityProviderStatus[] = []
  const conflicts: AvailabilityConflict[] = []

  if (googleRows.length > 0) {
    try {
      // Ask ScholarCal checks free time on a model's decision, so once agent
      // access is on it reads through Google's Calendar MCP server (SEC-015).
      // A failure there fails the check closed, exactly like a REST failure.
      const calendarIds = googleRows.map((row) => row.external_id)
      const access = await resolveGoogleAgentAccess(userId)
      const busy = access.via === 'mcp'
        ? await access.calendar.busyWindows(calendarIds, window)
        : await googleBusyViaRest(supabase, userId, calendarIds, window, checkedAt)

      conflicts.push(...busy.filter((entry) => overlapsRequestedWindow(entry, window)).map((entry) => ({
        provider: 'google' as const,
        calendar_id: entry.calendarId,
        start: entry.start,
        end: entry.end,
      })))
      providers.push({
        provider: 'google', state: 'verified', checked_calendar_count: googleRows.length,
        checked_at: checkedAt, error: null,
      })
    } catch (error) {
      providers.push({
        provider: 'google', state: 'failed', checked_calendar_count: googleRows.length,
        checked_at: checkedAt, error: integrationErrorMessage(error),
      })
    }
  }

  if (microsoftRows.length > 0) {
    try {
      const connection = await getMicrosoftConnection(supabase, userId)
      if (!connection) throw new Error('MICROSOFT_CONNECTION_NOT_ACTIVE')
      const fresh = await ensureFreshMicrosoftToken(supabase, connection)
      const busy = await queryMicrosoftFreeBusy(fresh, microsoftRows.map((row) => ({
        externalId: row.external_id,
        isPrimary: row.is_primary === true,
      })), window)
      conflicts.push(...busy.filter((entry) => overlapsRequestedWindow(entry, window)).map((entry) => ({
        provider: 'microsoft' as const,
        calendar_id: entry.calendarId,
        start: entry.start,
        end: entry.end,
      })))
      providers.push({
        provider: 'microsoft', state: 'verified', checked_calendar_count: microsoftRows.length,
        checked_at: checkedAt, error: null,
      })
    } catch (error) {
      providers.push({
        provider: 'microsoft', state: 'failed', checked_calendar_count: microsoftRows.length,
        checked_at: checkedAt, error: integrationErrorMessage(error),
      })
    }
  }

  if (caldavRows.length > 0) {
    try {
      const connection = await getCalDavConnection(supabase, userId)
      if (!connection) throw new Error('CALDAV_CONNECTION_NOT_ACTIVE')
      const fresh = await ensureFreshCalDavToken(supabase, connection)
      const busy = await queryCalDavFreeBusy(fresh, caldavRows.map((row) => row.external_id), window)
      conflicts.push(...busy.filter((entry) => overlapsRequestedWindow(entry, window)).map((entry) => ({
        provider: 'caldav' as const,
        calendar_id: entry.calendarId,
        start: entry.start,
        end: entry.end,
      })))
      providers.push({
        provider: 'caldav',
        state: 'verified',
        checked_calendar_count: caldavRows.length,
        checked_at: checkedAt,
        error: null,
      })
    } catch (error) {
      providers.push({
        provider: 'caldav',
        state: 'failed',
        checked_calendar_count: caldavRows.length,
        checked_at: checkedAt,
        error: integrationErrorMessage(error),
      })
    }
  }

  // Calendly is looked up directly rather than through external_calendars,
  // because it exposes no calendar list to pick from — it is a single merged
  // busy-times feed, so it never produces rows in that table and would be
  // invisible to the provider filtering above.
  //
  // This is the half of the Calendly integration that can be an API call. The
  // reverse direction (ScholarCal bookings blocking Calendly) is not: Calendly
  // has no write endpoint for busy blocks, and instead reads whichever calendar
  // ScholarCal already writes to. See lib/integrations/calendly.ts.
  let calendlyConnection: Awaited<ReturnType<typeof getCalendlyConnection>> = null
  try {
    calendlyConnection = await getCalendlyConnection(supabase, userId)
  } catch (error) {
    // Connection lookup is part of verification. Treating a storage or shape
    // failure as "not connected" would incorrectly report the user as free.
    providers.push({
      provider: 'calendly',
      state: 'failed',
      checked_calendar_count: 0,
      checked_at: checkedAt,
      error: integrationErrorMessage(error),
    })
  }
  if (calendlyConnection) {
    try {
      const fresh = await ensureFreshCalendlyToken(supabase, calendlyConnection)
      const busy = await queryCalendlyFreeBusy(fresh, window)
      conflicts.push(...busy.filter((entry) => overlapsRequestedWindow(entry, window)).map((entry) => ({
        provider: 'calendly' as const,
        calendar_id: entry.calendarId,
        start: entry.start,
        end: entry.end,
        kind: entry.kind,
      })))
      providers.push({
        provider: 'calendly',
        state: 'verified',
        // One logical feed, not a set of calendars.
        checked_calendar_count: 1,
        checked_at: checkedAt,
        error: null,
      })
    } catch (error) {
      // Reported as failed, never silently skipped: a swallowed Calendly error
      // would let the assistant propose a slot the user has already sold.
      providers.push({
        provider: 'calendly',
        state: 'failed',
        checked_calendar_count: 1,
        checked_at: checkedAt,
        error: integrationErrorMessage(error),
      })
    }
  }

  const verified = providers.every((provider) => provider.state === 'verified')
  return {
    verified,
    available: verified && conflicts.length === 0,
    checked_at: checkedAt,
    providers,
    conflicts,
  }
}

async function googleBusyViaRest(
  supabase: SupabaseClient<Database>,
  userId: string,
  calendarIds: string[],
  window: { start: Date; end: Date },
  checkedAt: string,
) {
  const connection = await getGoogleConnection(supabase, userId)
  if (!connection) throw new Error('GOOGLE_CONNECTION_NOT_ACTIVE')
  const availability = await withGoogleAuthRetry(supabase, connection, fresh => queryGoogleAvailability(
    fresh,
    calendarIds,
    window,
  ))

  if (availability.retiredCalendarIds.length > 0) {
    const { error: retirementError } = await (supabase as any)
      .from('external_calendars')
      .update({
        sync_enabled: false,
        is_write_default: false,
        use_for_availability: false,
        updated_at: checkedAt,
      })
      .eq('user_id', userId)
      .eq('connection_id', connection.id)
      .in('external_id', availability.retiredCalendarIds)
    if (retirementError) {
      console.warn('[schedule.availability] failed to persist retired Google calendars', {
        retiredCalendarCount: availability.retiredCalendarIds.length,
        errorCode: retirementError.code ?? null,
      })
    }
  }
  return availability.busy
}
