/**
 * GET /api/unified/sync/status?sync_run_id=<uuid>
 *
 * Returns the current status of a sync run by ID.
 * Used by the frontend to poll after triggering a sync.
 *
 * Response: SyncRunStatus
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const syncRunId = searchParams.get('sync_run_id')

  if (!syncRunId) {
    return NextResponse.json({ error: 'sync_run_id is required' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('sync_runs')
    .select('id, status, started_at, ended_at, events_fetched, events_inserted, events_updated, events_staled, error_detail')
    .eq('id', syncRunId as never)
    .eq('user_id', user.id as never)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Sync run not found' }, { status: 404 })

  return NextResponse.json(data)
}
