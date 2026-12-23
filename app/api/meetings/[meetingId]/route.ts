import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { loadLectureNotes, type LectureNotes } from '@/lib/meetings/lectureNotes'
import { meetingOrganizationPatchSchema, setMeetingOrganization } from '@/lib/notes/orgTags'
import { sharingErrorResponse } from '@/lib/notes/sharingHttp'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  try {
    const { meetingId } = await params
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase, user } = auth

    const db = supabase as any

    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id,title,status,started_at,stopped_at,summary_status,recommendations_status,transcript_status,metadata,organization_id')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) return NextResponse.json({ error: meetingError.message }, { status: 500 })
    if (!meeting) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })

    // The owner-scoped session read above must finish before any artifact read;
    // the independent artifact reads then run concurrently in one stage instead
    // of four sequential database round trips.
    //
    // The editable, LaTeX-rendering copy of this summary lives on the note this
    // meeting owns. Returning its id is what lets the meetings surface send the
    // user there instead of showing markdown as literal text. Additive, so it
    // fails quietly: a meeting recorded before notes were linked simply has no
    // note, and nothing about looking for one should break the detail endpoint.
    const loadLinkedNoteId = async (): Promise<string | null> => {
      try {
        const { data: linkedNote } = await db
          .from('notes')
          .select('id')
          .eq('meeting_id', meetingId)
          .eq('user_id', user.id)
          .is('deleted_at', null)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle()
        return (linkedNote as { id?: string } | null)?.id ?? null
      } catch {
        return null
      }
    }

    // MTG-028: questions (with answers), key topics and insights saved while
    // recording. Additive and best-effort like the linked note: a missing
    // table or a read error shows no notes rather than failing the detail.
    const loadNotes = async (): Promise<LectureNotes | null> => {
      try {
        return await loadLectureNotes(db, user.id, meetingId)
      } catch {
        return null
      }
    }

    const [{ data: summary }, { data: recommendations }, { data: actionItems }, noteId, lectureNotes] = await Promise.all([
      db
        .from('meeting_summaries')
        .select('summary_markdown,decisions,risks,follow_up_email_draft')
        .eq('meeting_id', meetingId)
        .eq('user_id', user.id)
        .maybeSingle(),
      db
        .from('meeting_recommendations')
        .select('*')
        .eq('meeting_id', meetingId)
        .eq('user_id', user.id),
      db
        .from('meeting_action_items')
        .select('*')
        .eq('meeting_id', meetingId)
        .eq('user_id', user.id),
      loadLinkedNoteId(),
      loadNotes(),
    ])

    return NextResponse.json({
      success: true,
      data: {
        ...meeting,
        summary_markdown: summary?.summary_markdown ?? null,
        follow_up_email_draft: summary?.follow_up_email_draft ?? null,
        note_id: noteId,
        decisions: summary?.decisions ?? [],
        risks: summary?.risks ?? [],
        recommendations: recommendations ?? [],
        action_items: actionItems ?? [],
        lecture_notes: lectureNotes,
      },
    })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to load meeting detail' }, { status: 500 })
  }
}

// ORG-008: tag (or clear) the owner's meeting with an organization they
// belong to. Tagging shares nothing: the recording, transcript and summary
// stay private to the owner.
export async function PATCH(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = meetingOrganizationPatchSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Send { organization_id: <id> | null }' }, { status: 400 })
  try {
    const { meetingId } = await params
    const meeting = await setMeetingOrganization(auth.supabase as any, auth.user.id, meetingId, body.data.organization_id)
    return NextResponse.json({ success: true, data: meeting })
  } catch (error) {
    const known = sharingErrorResponse(error)
    if (known) return known
    return NextResponse.json({ error: 'Could not tag the meeting' }, { status: 500 })
  }
}
