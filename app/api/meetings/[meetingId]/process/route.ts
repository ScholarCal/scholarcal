import { NextResponse } from 'next/server'
import { z } from 'zod'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest, type AuthenticatedRequest } from '@/lib/auth/requestAuth'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { processMeetingArtifacts } from '@/lib/meetings/process'

const processSchema = z.object({
  generate_summary: z.boolean().optional().default(true),
  generate_recommendations: z.boolean().optional().default(true),
  extract_action_items: z.boolean().optional().default(true),
  create_follow_up_events: z.boolean().optional().default(false),
  style: z.enum(['briefing', 'detailed', 'bullet']).optional().default('briefing'),
})

export const dynamic = 'force-dynamic'

// Summary, recommendations and action items are three sequential model calls,
// and the meetings page invokes this synchronously the moment recording stops.
// Comfortably past the 10s default.
export const maxDuration = 60

export async function POST(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  const { meetingId } = await params
  let auth: AuthenticatedRequest | null = null
  try {
    if (!isMeetingsV1Enabled()) return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })

    auth = await authenticateRequest(request)
    if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const body = await request.json().catch(() => ({}))
    const parsed = processSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })

    const { data: meeting, error: meetingError } = await (supabase as any)
      .from('meeting_sessions')
      .select('id,usage_reservation_id,recording_quota_exempt_reason')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) return NextResponse.json({ error: meetingError.message }, { status: 500 })
    if (!meeting) return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })
    if (!meeting.usage_reservation_id && meeting.recording_quota_exempt_reason !== 'note_import') {
      return NextResponse.json({
        error: 'Artifact processing requires a recorded meeting',
        code: 'MEETING_RECORDED_QUOTA_REQUIRED',
      }, { status: 409 })
    }

    const result = await processMeetingArtifacts({
      db: supabase as any,
      meetingId: meeting.id,
      userId: user.id,
      options: parsed.data,
    })

    if (result.outcome === 'in_progress') {
      const retryAfter = result.retryAfterSeconds ?? 2
      console.info('[meetings.process]', { code: 'MEETING_PROCESS_IN_PROGRESS', meetingId: meeting.id, userId: user.id, retryAfter })
      return NextResponse.json({
        success: true,
        code: 'MEETING_PROCESS_IN_PROGRESS',
        data: {
          meeting_id: meeting.id,
          follow_up_events_created: result.followUpEventsCreated,
          retry_after_seconds: retryAfter,
        },
      }, {
        status: 202,
        headers: { 'Retry-After': String(retryAfter) },
      })
    }

    const code = result.outcome === 'cached'
      ? 'MEETING_PROCESS_ALREADY_COMPLETED'
      : 'MEETING_PROCESS_OK'
    console.info('[meetings.process]', { code, meetingId: meeting.id, userId: user.id, followUpEventsCreated: result.followUpEventsCreated })
    return NextResponse.json({
      success: true,
      code,
      data: { meeting_id: meeting.id, follow_up_events_created: result.followUpEventsCreated },
    })
  } catch (error) {
    try {
      if (auth?.user.id) {
        await (auth.supabase as any)
          .from('meeting_sessions')
          .update({ status: 'failed' })
          .eq('id', meetingId)
          .eq('user_id', auth.user.id)
      }
    } catch {
      // swallow secondary failure and keep original error response
    }
    const message = error instanceof Error ? error.message : 'Failed to process meeting'
    const stack = error instanceof Error ? error.stack : undefined
    console.error('[meetings.process.error]', { code: 'MEETING_PROCESS_FAILED', meetingId, error: message, stack })
    return NextResponse.json({ error: message, code: 'MEETING_PROCESS_FAILED' }, { status: 500 })
  }
}
