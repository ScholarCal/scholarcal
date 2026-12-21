import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { discoverCalDavCalendars } from '@/lib/integrations/caldav'
import { toExternalCalendarRow } from '@/lib/integrations/types'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  server_url: z.string().min(1).max(500),
  username: z.string().min(1).max(320),
  password: z.string().min(1).max(500),
  display_name: z.string().min(1).max(200).optional(),
})

function normalizeServerUrl(value: string): string {
  const url = new URL(value)
  return url.href
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  let serverUrl: string
  try {
    serverUrl = normalizeServerUrl(parsed.data.server_url)
  } catch {
    return NextResponse.json({ error: 'Invalid CalDAV server URL' }, { status: 400 })
  }

  const now = new Date().toISOString()
  const connectionUpsert = await supabase
    .from('calendar_integrations')
    .upsert({
      user_id: user.id,
      user_email: parsed.data.username,
      provider: 'caldav',
      status: 'active',
      access_token: parsed.data.password,
      refresh_token: null,
      token_expires_at: null,
      institution_base_url: serverUrl,
      provider_metadata: {
        displayName: parsed.data.display_name ?? null,
      },
      updated_at: now,
      created_at: now,
    }, { onConflict: 'user_id,provider' })
    .select('id, provider_metadata')
    .single()

  if (connectionUpsert.error || !connectionUpsert.data) {
    return NextResponse.json({
      error: 'Failed to save CalDAV connection',
      detail: connectionUpsert.error?.message ?? 'Unknown error',
    }, { status: 500 })
  }

  const connection = {
    id: connectionUpsert.data.id,
    userId: user.id,
    serverUrl,
    username: parsed.data.username,
    password: parsed.data.password,
    status: 'active' as const,
    principalUrl: null,
    calendarHomeUrl: null,
    displayName: parsed.data.display_name ?? null,
  }

  let discovery
  try {
    discovery = await discoverCalDavCalendars(connection)
  } catch (error) {
    if (error instanceof Error && error.message === 'CALDAV_AUTH_EXPIRED') {
      await supabase.from('calendar_integrations').update({ status: 'expired' }).eq('id', connection.id)
      return NextResponse.json({ error: 'CalDAV credentials were rejected. Check your server URL and app password.' }, { status: 401 })
    }
    return NextResponse.json({
      error: 'Failed to discover CalDAV calendars',
      detail: error instanceof Error ? error.message : 'Unknown error',
    }, { status: 502 })
  }

  const existingCalendarsRes = await supabase
    .from('external_calendars')
    .select('id, external_id, sync_enabled, is_write_default, use_for_availability')
    .eq('user_id', user.id)
    .eq('connection_id', connection.id)

  const existingByExternalId = new Map<string, {
    id: string
    sync_enabled: boolean | null
    is_write_default: boolean | null
    use_for_availability: boolean | null
  }>(
    (existingCalendarsRes.data ?? []).map((row: Record<string, unknown>) => [
      String(row.external_id),
      {
        id: String(row.id),
        sync_enabled: row.sync_enabled === null || row.sync_enabled === undefined ? null : Boolean(row.sync_enabled),
        is_write_default: row.is_write_default === null || row.is_write_default === undefined ? null : Boolean(row.is_write_default),
        use_for_availability: row.use_for_availability === null || row.use_for_availability === undefined ? null : Boolean(row.use_for_availability),
      },
    ]),
  )

  const writableCalendars = discovery.calendars.filter((calendar) => !calendar.isReadOnly)
  const defaultWritableId = writableCalendars[0]?.externalId ?? discovery.calendars[0]?.externalId ?? null

  const now2 = new Date().toISOString()
  const upsertCalendars = await supabase
    .from('external_calendars')
    .upsert(
      discovery.calendars.map((calendar) => {
        const existing = existingByExternalId.get(calendar.externalId)
        const isDefault = calendar.externalId === defaultWritableId && !calendar.isReadOnly
        return {
          ...toExternalCalendarRow(calendar),
          sync_enabled: existing?.sync_enabled ?? true,
          is_write_default: existing?.is_write_default ?? isDefault,
          use_for_availability: existing?.use_for_availability ?? isDefault,
          updated_at: now2,
        }
      }),
      { onConflict: 'connection_id,external_id', ignoreDuplicates: false },
    )

  if (upsertCalendars.error) {
    return NextResponse.json({
      error: 'Connected CalDAV account, but failed to save calendars',
      detail: upsertCalendars.error.message,
    }, { status: 500 })
  }

  const { error: metadataUpdateError } = await supabase
    .from('calendar_integrations')
    .update({
      status: 'active',
      last_sync_at: now2,
      provider_metadata: {
        principalUrl: discovery.principalUrl,
        calendarHomeUrl: discovery.calendarHomeUrl,
        displayName: parsed.data.display_name ?? null,
      },
    })
    .eq('id', connection.id)

  if (metadataUpdateError) {
    return NextResponse.json({
      error: 'Connected CalDAV account, but failed to persist metadata',
      detail: metadataUpdateError.message,
    }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    connectionId: connection.id,
    calendars: discovery.calendars.map((calendar) => ({
      id: calendar.id,
      externalId: calendar.externalId,
      name: calendar.name,
      writable: !calendar.isReadOnly,
      isPrimary: calendar.isPrimary,
      syncEnabled: true,
    })),
  }, { status: 201 })
}

