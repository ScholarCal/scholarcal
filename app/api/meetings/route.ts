import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { parseMeetingsQuery } from './pagination'

export const dynamic = 'force-dynamic'

type MeetingRow = { id: string; status: string; [key: string]: unknown }

/**
 * When anything last arrived for each `recording` row (MTG-025): an uploaded
 * audio segment, or a transcript segment (external recorders deliver text
 * through the provider callback and never upload audio).
 *
 * A row can stay `recording` long after its client is gone (a closed tab, an
 * app killed mid-meeting). The companion used to follow such a row and show
 * its transcript as if the meeting were still live. Every capture path writes
 * one of these at least once a minute while it runs. A failed lookup leaves
 * the field out and the list still answers.
 */
async function newestCreatedAt(db: any, table: string, userId: string, meetingId: string): Promise<string | null> {
  const { data, error } = await db
    .from(table)
    .select('created_at')
    .eq('user_id', userId)
    .eq('meeting_id', meetingId)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  return Array.isArray(data) && typeof data[0]?.created_at === 'string' ? data[0].created_at : null
}

async function withLastActivity(db: any, userId: string, rows: MeetingRow[]): Promise<MeetingRow[]> {
  const recording = rows.filter((row) => row.status === 'recording')
  if (!recording.length) return rows
  const lastActivity = new Map<string, string | null>()
  try {
    await Promise.all(recording.slice(0, 5).map(async (row) => {
      const times = await Promise.all([
        newestCreatedAt(db, 'meeting_audio_segment_jobs', userId, row.id),
        newestCreatedAt(db, 'meeting_transcript_segments', userId, row.id),
      ])
      const newest = times
        .filter((time): time is string => time !== null)
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null
      lastActivity.set(row.id, newest)
    }))
  } catch {
    return rows
  }
  return rows.map((row) => (lastActivity.has(row.id) ? { ...row, last_activity_at: lastActivity.get(row.id) } : row))
}

export async function GET(request: Request) {
  try {
    const query = parseMeetingsQuery(new URL(request.url).searchParams)
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase, user } = auth

    let builder = (supabase as any)
      .from('meeting_sessions')
      .select('id,title,status,started_at,stopped_at,summary_status,recommendations_status,transcript_status,organization_id', { count: 'exact' })
      .eq('user_id', user.id)
      .order('started_at', { ascending: false })
    if (query.statuses) {
      builder = builder.in('status', query.statuses)
    }
    // ORG-008: the caller's own meetings tagged with one organization.
    if (query.organizationId === null) {
      return NextResponse.json({ error: 'organization_id must be an id' }, { status: 400 })
    }
    if (query.organizationId) builder = builder.eq('organization_id', query.organizationId)

    const { data, error, count } = await builder.range(query.offset, query.to)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      data: await withLastActivity(supabase, user.id, (data ?? []) as MeetingRow[]),
      count: count ?? null,
      page: query.page,
      limit: query.limit,
    })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to load meetings' }, { status: 500 })
  }
}
