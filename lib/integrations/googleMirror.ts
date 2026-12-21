import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { writeEventToGoogle, updateEventOnGoogle, type GoogleConnection } from './google'
import { withGoogleAuthRetry } from './googleAuthRetry'

type CommitmentEvent = {
  id: string
  title: string
  description: string | null
  location?: string | null
  start_time: string
  end_time: string
  status: string | null
}

function isGoogleTokenExpiredError(error: unknown) {
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error ?? '')
  const normalized = message.toLowerCase()
  if (normalized.startsWith('google_token_refresh_')) return false

  const responseStatus = (error as { response?: { status?: unknown } })?.response?.status
  const rawCode = (error as { code?: unknown })?.code
  const normalizedCode = rawCode == null ? '' : String(rawCode).trim().toLowerCase()
  const rawStatus = rawCode
    ?? (error as { code?: unknown; status?: unknown })?.status
    ?? responseStatus
  const status = rawStatus == null ? '' : String(rawStatus).trim()

  const providerReasonsRaw = (error as {
    response?: { data?: { error?: { errors?: Array<{ reason?: unknown }> } } }
  })?.response?.data?.error?.errors
  const providerReasons = Array.isArray(providerReasonsRaw)
    ? providerReasonsRaw.map((entry) => String(entry?.reason ?? '').toLowerCase())
    : []

  const providerStatusRaw = (error as { response?: { data?: { error?: { status?: unknown } } } })
    ?.response?.data?.error?.status
  const providerStatus = providerStatusRaw == null ? '' : String(providerStatusRaw).trim().toLowerCase()

  const providerErrorRaw = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error
  const providerCodeRaw = typeof providerErrorRaw === 'object' && providerErrorRaw !== null
    ? (providerErrorRaw as { code?: unknown }).code
    : undefined
  const providerCode = providerCodeRaw == null ? '' : String(providerCodeRaw).trim().toLowerCase()
  const providerErrorText = providerErrorRaw == null ? '' : String(providerErrorRaw).trim().toLowerCase()

  return (
    normalized === 'google_auth_expired' ||
    status === '401' ||
    providerCode === '401' ||
    normalizedCode === 'invalid_grant' ||
    normalizedCode === 'invalidgrant' ||
    providerErrorText.includes('invalid_grant') ||
    providerErrorText.includes('unauthorized') ||
    providerReasons.includes('autherror') ||
    providerReasons.includes('invalidcredentials') ||
    providerStatus === 'unauthenticated' ||
    normalized.includes('invalid_grant') ||
    normalized.includes('token has been expired') ||
    normalized.includes('token is expired') ||
    normalized.includes('token expired') ||
    normalized.includes('unauthorized') ||
    normalized.includes('invalid credentials') ||
    normalized.includes('401')
  )
}

function isUniqueViolation(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const rawCode = (error as { code?: unknown }).code
  const code = rawCode == null ? '' : String(rawCode).trim()
  if (code === '23505') return true

  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? '')
  const details = String((error as { details?: unknown }).details ?? '')
  const normalized = `${message} ${details}`.toLowerCase()
  return (
    normalized.includes('duplicate key') ||
    normalized.includes('duplicate entry') ||
    normalized.includes('already exists') ||
    normalized.includes('unique constraint') ||
    normalized.includes('violates constraint')
  )
}

async function markGoogleIntegrationExpired(supabase: SupabaseClient<Database>, userId: string) {
  await supabase
    .from('calendar_integrations')
    .update({
      status: 'expired',
      last_sync_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('provider', 'google')
}

export async function upsertGoogleMirrorForCommitment(
  supabase: SupabaseClient<Database>,
  params: { userId: string; event: CommitmentEvent; createMeetingLink?: boolean }
) {
  const { userId, event, createMeetingLink = false } = params

  const normalizedStatus = typeof event.status === 'string' ? event.status.trim().toLowerCase() : ''
  if (normalizedStatus !== 'confirmed') {
    return { skipped: true as const, reason: 'not_confirmed' as const }
  }

  const { data: integration, error: integrationError } = await supabase
    .from('calendar_integrations')
    .select('id, access_token, refresh_token, token_expires_at')
    .eq('user_id', userId)
    .eq('provider', 'google')
    .in('status', ['active', 'expired'])
    .maybeSingle()

  if (integrationError) {
    throw integrationError
  }

  const hasAccessToken = typeof integration?.access_token === 'string' && integration.access_token.trim().length > 0
  const hasRefreshToken = typeof integration?.refresh_token === 'string' && integration.refresh_token.trim().length > 0

  const tokenExpiresAtMs = integration?.token_expires_at ? Date.parse(integration.token_expires_at) : NaN
  if (!hasRefreshToken && Number.isFinite(tokenExpiresAtMs) && tokenExpiresAtMs <= Date.now()) {
    await markGoogleIntegrationExpired(supabase, userId)
    return { skipped: true as const, reason: 'token_expired' as const }
  }

  if (!hasAccessToken && !hasRefreshToken) {
    return { skipped: true as const, reason: 'no_google_connection' as const }
  }

  const connection: GoogleConnection = {
    id: integration!.id,
    userId,
    accessToken: hasAccessToken ? integration!.access_token! : '',
    refreshToken: hasRefreshToken ? integration!.refresh_token!.trim() : null,
    tokenExpiresAt: integration!.token_expires_at ?? null,
    syncCursor: null,
  }

  const eventData = {
    title: event.title,
    startTime: event.start_time,
    endTime: event.end_time,
    description: event.description ?? undefined,
    location: event.location ?? undefined,
    addMeet: createMeetingLink,
  }

  const { data: mirrorLink, error: mirrorLinkError } = await supabase
    .from('event_links')
    .select('external_event_id')
    .eq('user_event_id', event.id)
    .eq('link_type', 'mirror')
    .maybeSingle()

  if (mirrorLinkError) {
    throw mirrorLinkError
  }

  if (mirrorLink?.external_event_id) {
    const { data: externalEvent, error: externalEventError } = await supabase
      .from('external_events')
      .select('id, external_calendar_id, external_event_id')
      .eq('id', mirrorLink.external_event_id)
      .maybeSingle()

    if (externalEventError) {
      throw externalEventError
    }

    if (externalEvent?.external_event_id) {
      try {
        await withGoogleAuthRetry(supabase, connection, fresh => updateEventOnGoogle(
          fresh,
          externalEvent.external_calendar_id || 'primary',
          externalEvent.external_event_id,
          eventData
        ))
      } catch (error) {
        if (isGoogleTokenExpiredError(error)) {
          await markGoogleIntegrationExpired(supabase, userId)
          return { skipped: true as const, reason: 'token_expired' as const }
        }
        throw error
      }

      await supabase
        .from('external_events')
        .update({
          title: event.title,
          description: event.description,
          location: event.location,
          start_time: event.start_time,
          end_time: event.end_time,
          status: event.status,
          is_stale: false,
          last_seen_at: new Date().toISOString(),
        })
        .eq('id', externalEvent.id)

      return { skipped: false as const, mode: 'updated' as const }
    }
  }

  let googleEvent
  try {
    googleEvent = await withGoogleAuthRetry(supabase, connection, fresh => writeEventToGoogle(
      fresh,
      'primary',
      { ...eventData, idempotencyKey: `mirror:${userId}:${event.id}` }
    ))
  } catch (error) {
    if (isGoogleTokenExpiredError(error)) {
      await markGoogleIntegrationExpired(supabase, userId)
      return { skipped: true as const, reason: 'token_expired' as const }
    }
    throw error
  }

  const mirrorExternalEventId = googleEvent.googleEventId ?? event.id

  const { data: insertedExternal, error: insertExternalError } = await supabase
    .from('external_events')
    .insert({
      user_id: userId,
      provider: 'google',
      external_calendar_id: 'primary',
      external_event_id: mirrorExternalEventId,
      source_type: 'event',
      title: event.title,
      description: event.description,
      location: event.location,
      start_time: event.start_time,
      end_time: event.end_time,
      all_day: false,
      timezone: null,
      status: event.status,
      source_metadata: googleEvent as any,
      is_stale: false,
      last_seen_at: new Date().toISOString(),
    })
    .select('id')
    .single()

  let externalIdForLink: string | null = insertedExternal?.id ?? null

  if (!externalIdForLink && insertExternalError) {
    if (!isUniqueViolation(insertExternalError)) {
      throw insertExternalError
    }

    const { data: existingExternal, error: existingExternalError } = await supabase
      .from('external_events')
      .select('id')
      .eq('user_id', userId)
      .eq('provider', 'google')
      .eq('external_calendar_id', 'primary')
      .eq('external_event_id', mirrorExternalEventId)
      .maybeSingle()

    if (existingExternalError && !isUniqueViolation(existingExternalError)) {
      throw existingExternalError
    }

    externalIdForLink = existingExternal?.id ?? null
  }

  if (externalIdForLink) {
    try {
      const { error } = await supabase.from('event_links').insert({
        user_event_id: event.id,
        external_event_id: externalIdForLink,
        link_type: 'mirror',
      })

      if (error && !isUniqueViolation(error)) {
        throw error
      }
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }
    }
  }

  return { skipped: false as const, mode: 'created' as const }
}
