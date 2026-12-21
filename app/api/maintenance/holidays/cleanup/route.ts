import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { redundantHolidayIds } from '@/lib/calendar/holidayDedup'

export const dynamic = 'force-dynamic'

/**
 * One-time cleanup: physically remove duplicate LOCAL holiday rows from
 * user_events for the signed-in user (e.g. two "Independence Day" entries on the
 * same day). Safe because these are local rows — provider holiday calendars live
 * in external_events and are deduped at display time, not deleted here (deleting
 * them is futile; the next sync recreates them).
 *
 * POST returns { removed, ids }. GET is a dry run returning the same shape
 * without deleting.
 */
async function findRedundant(userId: string) {
  const supabase = await createClient()

  // Candidate holiday rows: all-day local events. redundantHolidayIds only ever
  // returns duplicates of recognized holidays, so ordinary all-day events
  // (birthdays, trips) are never selected.
  const { data, error } = await supabase
    .from('user_events')
    .select('id, title, start_time, all_day')
    .eq('user_id', userId)
    .eq('all_day', true)

  if (error) throw error

  const candidates = (data ?? []).map((row) => ({
    id: row.id as string,
    title: (row.title as string) ?? '',
    start_time: row.start_time as string,
    all_day: true,
    course_name: null,
    course_context_code: null,
    external_calendar_id: null,
  }))

  return { supabase, ids: redundantHolidayIds(candidates) }
}

export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  try {
    const { ids } = await findRedundant(user.id)
    return NextResponse.json({ dryRun: true, removed: ids.length, ids })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: 'cleanup_failed', message }, { status: 500 })
  }
}

export async function POST() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  try {
    const { ids } = await findRedundant(user.id)
    if (ids.length === 0) {
      return NextResponse.json({ removed: 0, ids: [] })
    }

    // Scope the delete to this user's own rows as a belt-and-suspenders guard.
    const { error: delError } = await supabase
      .from('user_events')
      .delete()
      .eq('user_id', user.id)
      .in('id', ids)

    if (delError) throw delError

    return NextResponse.json({ removed: ids.length, ids })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: 'cleanup_failed', message }, { status: 500 })
  }
}
