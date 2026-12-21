import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  getGoogleConnection,
  ensureFreshToken,
  listCalendars,
  listEvents,
} from '@/lib/integrations/google'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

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

  const { searchParams } = new URL(request.url)
  const calendarId = searchParams.get('calendarId') ?? 'primary'

  // Default window: past 7 days to 120 days ahead
  const start = new Date()
  start.setDate(start.getDate() - 7)
  const end = new Date()
  end.setDate(end.getDate() + 120)

  try {
    const result = await listEvents(
      freshConnection,
      [calendarId],
      { start, end },
      {} // no sync cursors for ad-hoc listing
    )
    return NextResponse.json({ events: result.events })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to list events' },
      { status: 502 }
    )
  }
}
