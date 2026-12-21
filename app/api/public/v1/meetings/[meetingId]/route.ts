import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'

export const dynamic = 'force-dynamic'

const meetingIdSchema = z.string().uuid()

// Agent-facing read of a single meeting with its summary, decisions, risks,
// recommendations, action items, and linked note id. Read-only mirror of
// GET /api/meetings/[meetingId], authenticated by API key + agent:read.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> },
) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const parsedId = meetingIdSchema.safeParse((await params).meetingId)
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid meeting id' }, { status: 400 })
  }
  const meetingId = parsedId.data
  const db = supabase as any

  const { data: meeting, error: meetingError } = await db
    .from('meeting_sessions')
    .select(
      'id,title,status,started_at,stopped_at,summary_status,recommendations_status,transcript_status,metadata',
    )
    .eq('id', meetingId)
    .eq('user_id', auth.userId)
    .maybeSingle()

  if (meetingError) return NextResponse.json({ error: meetingError.message }, { status: 500 })
  if (!meeting) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })

  const { data: summary } = await db
    .from('meeting_summaries')
    .select('summary_markdown,decisions,risks')
    .eq('meeting_id', meetingId)
    .eq('user_id', auth.userId)
    .maybeSingle()

  const { data: recommendations } = await db
    .from('meeting_recommendations')
    .select('*')
    .eq('meeting_id', meetingId)
    .eq('user_id', auth.userId)

  const { data: actionItems } = await db
    .from('meeting_action_items')
    .select('*')
    .eq('meeting_id', meetingId)
    .eq('user_id', auth.userId)

  // Additive, fails quietly: a meeting recorded before notes were linked simply
  // has no note, and looking for one must never break the detail endpoint.
  let noteId: string | null = null
  try {
    const { data: linkedNote } = await db
      .from('notes')
      .select('id')
      .eq('meeting_id', meetingId)
      .eq('user_id', auth.userId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    noteId = (linkedNote as { id?: string } | null)?.id ?? null
  } catch {
    noteId = null
  }

  return NextResponse.json({
    success: true,
    data: {
      ...meeting,
      summary_markdown: summary?.summary_markdown ?? null,
      note_id: noteId,
      decisions: summary?.decisions ?? [],
      risks: summary?.risks ?? [],
      recommendations: recommendations ?? [],
      action_items: actionItems ?? [],
    },
  })
}
