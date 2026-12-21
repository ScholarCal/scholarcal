import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { getGoogleConnection, ensureFreshToken, listCalendars } from '@/lib/integrations/google'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const connection = await getGoogleConnection(supabase, user.id)
  if (!connection) {
    return NextResponse.json(
      { error: 'Google Calendar not connected. Connect in Settings first.' },
      { status: 400 }
    )
  }

  let freshConnection
  try {
    freshConnection = await ensureFreshToken(supabase, connection)
  } catch {
    return NextResponse.json(
      { error: 'Google token expired. Please reconnect in Settings.' },
      { status: 401 }
    )
  }

  try {
    const calendars = await listCalendars(freshConnection)

    // Annotate with the persisted rows so the UI can render the sync toggle
    // (row id for PATCH /api/integrations/calendars/:id, current sync_enabled).
    const { data: storedCalendars } = await (supabase as any)
      .from('external_calendars')
      .select('id, external_id, sync_enabled')
      .eq('user_id', user.id)
      .eq('connection_id', freshConnection.id)

    const storedByExternalId = new Map<string, { id: string; sync_enabled: boolean }>(
      (storedCalendars ?? []).map((row: { id: string; external_id: string; sync_enabled: boolean }) => [
        row.external_id,
        { id: row.id, sync_enabled: row.sync_enabled },
      ]),
    )

    return NextResponse.json({
      calendars: calendars.map((calendar) => ({
        ...calendar,
        calendarRowId: storedByExternalId.get(calendar.externalId)?.id ?? null,
        syncEnabled: storedByExternalId.get(calendar.externalId)?.sync_enabled ?? true,
      })),
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to list calendars' },
      { status: 502 }
    )
  }
}
