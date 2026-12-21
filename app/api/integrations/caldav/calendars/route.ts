import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { discoverCalDavCalendars, ensureFreshToken, getCalDavConnection } from '@/lib/integrations/caldav'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const connection = await getCalDavConnection(supabase, user.id)
  if (!connection) {
    return NextResponse.json({ error: 'CalDAV not connected. Connect in Settings first.' }, { status: 400 })
  }

  let freshConnection
  try {
    freshConnection = await ensureFreshToken(supabase, connection)
  } catch {
    return NextResponse.json({ error: 'CalDAV credentials expired. Please reconnect in Settings.' }, { status: 401 })
  }

  try {
    const discovery = await discoverCalDavCalendars(freshConnection)
    const { data: storedCalendars } = await supabase
      .from('external_calendars')
      .select('id, external_id, sync_enabled, is_write_default, use_for_availability')
      .eq('user_id', user.id)
      .eq('connection_id', connection.id)

    const storedByExternalId = new Map<string, {
      id: string
      sync_enabled: boolean | null
      is_write_default: boolean | null
      use_for_availability: boolean | null
    }>(
      (storedCalendars ?? []).map((row: Record<string, unknown>) => [
        String(row.external_id),
        {
          id: String(row.id),
          sync_enabled: row.sync_enabled === null || row.sync_enabled === undefined ? null : Boolean(row.sync_enabled),
          is_write_default: row.is_write_default === null || row.is_write_default === undefined ? null : Boolean(row.is_write_default),
          use_for_availability: row.use_for_availability === null || row.use_for_availability === undefined ? null : Boolean(row.use_for_availability),
        },
      ]),
    )

    return NextResponse.json({
      calendars: discovery.calendars.map((calendar) => ({
        ...calendar,
        calendarRowId: storedByExternalId.get(calendar.externalId)?.id ?? null,
        syncEnabled: storedByExternalId.get(calendar.externalId)?.sync_enabled ?? true,
        isWriteDefault: storedByExternalId.get(calendar.externalId)?.is_write_default ?? false,
        useForAvailability: storedByExternalId.get(calendar.externalId)?.use_for_availability ?? false,
      })),
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to list CalDAV calendars' },
      { status: 502 },
    )
  }
}

