import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

const RESULT_LIMIT = 25

/**
 * Title/location search across the owner's own canonical events.
 *
 * Deliberately narrower than /api/unified/events: that route resolves every
 * provider, shared calendar, and holiday/birthday source for a date range,
 * which a text search across all time does not need and would make slow.
 * Search only needs to answer "where is the thing called X", which this
 * table alone already answers for everything ScholarCal created or synced.
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const query = new URL(request.url).searchParams.get('q')?.trim() ?? ''
  if (query.length < 2) {
    return NextResponse.json({ events: [] })
  }

  // A single-column .ilike() call is parameterized by the client library, unlike
  // .or() with an interpolated string, which would hand PostgREST's filter
  // parser a value that can contain its own commas/parens.
  const escaped = query.replace(/[%_]/g, (match) => `\\${match}`)
  const { data, error } = await (supabase as any)
    .from('user_events')
    .select('id,title,location,start_time,end_time,all_day,status')
    .eq('user_id', user.id)
    .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
    .ilike('title', `%${escaped}%`)
    .order('start_time', { ascending: true })
    .limit(RESULT_LIMIT)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ events: data ?? [] })
}
