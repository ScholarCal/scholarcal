import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { fetchPublicHolidayEvents } from '@/lib/publicCalendars/holidays'

export const dynamic = 'force-dynamic'

function parseIsoDate(value: string): Date | null {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const startParam = searchParams.get('start')
    const endParam = searchParams.get('end')
    const calendarIdParam = searchParams.get('calendar_id') ?? undefined

    if (!startParam || !endParam) {
      return NextResponse.json(
        { error: 'Missing required query params: start and end' },
        { status: 400 },
      )
    }

    const start = parseIsoDate(startParam)
    const end = parseIsoDate(endParam)
    if (!start || !end) {
      return NextResponse.json(
        { error: 'Invalid start or end datetime. Use ISO 8601 format.' },
        { status: 400 },
      )
    }
    if (end <= start) {
      return NextResponse.json(
        { error: 'Invalid range: end must be after start' },
        { status: 400 },
      )
    }

    const result = await fetchPublicHolidayEvents({
      startIso: start.toISOString(),
      endIso: end.toISOString(),
      calendarId: calendarIdParam,
    })

    return NextResponse.json({
      events: result.events,
      meta: {
        cached: result.cached,
        fetched_at: result.fetchedAt,
      },
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown holidays error'
    return NextResponse.json(
      {
        error: 'Failed to fetch public holiday events',
        detail: process.env.NODE_ENV !== 'production' ? message : undefined,
      },
      { status: 500 },
    )
  }
}
