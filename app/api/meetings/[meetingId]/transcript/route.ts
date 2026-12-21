import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

// Only what a reader renders (web live panel, meetings page, mobile app).
// language_code, confidence and created_at were sent on every poll and read by
// no caller (PERF-003).
const TRANSCRIPT_COLUMNS = 'segment_index,text,speaker_label,started_at_ms,ended_at_ms'

// Bearer as well as cookies: the iOS app shows the transcript while a meeting
// is still recording, and it carries a token rather than a session cookie.
export async function GET(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  try {
    const { meetingId } = await params
    const auth = await authenticateRequest(request)
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { supabase, user } = auth

    const db = supabase as any
    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) return NextResponse.json({ error: meetingError.message }, { status: 500 })
    if (!meeting) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })

    // Live pollers pass the last segment_index they hold and get only the tail,
    // instead of re-downloading the whole transcript every few seconds.
    const afterRaw = new URL(request.url).searchParams.get('after_index')
    const afterIndex = afterRaw === null ? null : Number.parseInt(afterRaw, 10)

    let query = db
      .from('meeting_transcript_segments')
      .select(TRANSCRIPT_COLUMNS)
      .eq('meeting_id', meetingId)
    if (afterIndex !== null && Number.isFinite(afterIndex)) query = query.gt('segment_index', afterIndex)
    const { data, error } = await query.order('segment_index', { ascending: true })

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    return NextResponse.json({ success: true, data: data ?? [] })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to load transcript' }, { status: 500 })
  }
}
