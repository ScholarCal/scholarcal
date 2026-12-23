import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { startMeetingSchema } from '@/lib/meetings/schema'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { getMeetingsProvider } from '@/lib/meetings/provider'
import {
  requestUsageIdempotencyKey,
  reserveWeeklyFeatureUsage,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'
import { safelyRefundWeeklyFeatureUsage } from '@/lib/billing/weeklyEntitlementsServer'
import { createZoomObfToken } from '@/lib/integrations/zoom'
import { ensureNoteForMeeting } from '@/lib/meetings/meetingNote'
import type { MeetingJoinAuthorization } from '@/lib/meetings/provider'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    if (!isMeetingsV1Enabled()) {
      return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })
    }

    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })
    }
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const body = await request.json().catch(() => null)
    const parsed = startMeetingSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
    }

    if (parsed.data.require_provider && (!parsed.data.meeting_url || !process.env.MEETILY_BASE_URL?.trim())) {
      return NextResponse.json({ error: 'The meeting recorder cannot join links right now.', code: 'BOT_UNAVAILABLE' }, { status: 503 })
    }

    const db = supabase as any
    const quotaKey = requestUsageIdempotencyKey(request, 'meeting-start')
    const quota = await reserveWeeklyFeatureUsage(db, 'meetings_recorded', {
      idempotencyKey: quotaKey,
      metadata: { source: parsed.data.source, client: auth.authMode },
    })
    if (!quota.allowed) {
      return NextResponse.json(weeklyUsageLimitPayload(quota), { status: 429 })
    }

    const reservationId = quota.reservationId!
    if (quota.idempotent) {
      const { data: existingMeeting, error: existingMeetingError } = await db
        .from('meeting_sessions')
        .select('id,status,started_at,metadata')
        .eq('user_id', user.id)
        .eq('usage_reservation_id', reservationId)
        .is('deleted_at', null)
        .maybeSingle()

      if (existingMeetingError) {
        throw new Error(existingMeetingError.message ?? 'Failed to resolve the existing meeting start')
      }

      if (existingMeeting?.id) {
        const metadata = existingMeeting.metadata && typeof existingMeeting.metadata === 'object'
          ? existingMeeting.metadata as Record<string, unknown>
          : {}
        return NextResponse.json({
          success: true,
          code: 'MEETING_START_IDEMPOTENT',
          data: {
            meeting_id: existingMeeting.id,
            external_session_id: typeof metadata.external_session_id === 'string'
              ? metadata.external_session_id
              : null,
            status: existingMeeting.status,
            started_at: existingMeeting.started_at,
          },
        })
      }

      // Another request can own this still-active reservation while it is
      // starting the external recorder and inserting the meeting row. Never
      // repeat that side effect or refund a reservation this request did not
      // create. The same idempotency key can be retried after the owner commits
      // or releases its reservation.
      return NextResponse.json({
        error: 'This meeting start is already in progress',
        code: 'MEETING_START_IN_PROGRESS',
      }, {
        status: 409,
        headers: { 'Retry-After': '2' },
      })
    }

    try {
      const shouldUseExternalProvider = Boolean(process.env.MEETILY_BASE_URL) && Boolean(parsed.data.meeting_url)
      const provider = shouldUseExternalProvider ? getMeetingsProvider() : {
        start: async () => ({
          external_session_id: `local-${crypto.randomUUID()}`,
          started_at: new Date().toISOString(),
        }),
      }
      let joinAuthorization: MeetingJoinAuthorization | undefined
      const isZoomMeeting = parsed.data.meeting_url
        ? /(^|\.)zoom\.us$/i.test(new URL(parsed.data.meeting_url).hostname)
        : false
      if (shouldUseExternalProvider && isZoomMeeting) {
        const mode = process.env.ZOOM_MEETING_CAPTURE_MODE?.trim().toLowerCase() || 'obf'
        if (mode === 'rtms') {
          joinAuthorization = { provider: 'zoom', mode: 'rtms' }
        } else if (mode === 'obf') {
          joinAuthorization = {
            provider: 'zoom',
            mode: 'obf',
            // OBF credentials are minted just-in-time, sent only to the trusted
            // recording provider, and deliberately never persisted below.
            obf_token: await createZoomObfToken(db, user.id),
          }
        } else {
          throw new Error('ZOOM_MEETING_CAPTURE_MODE must be obf or rtms')
        }
      }
      const started = await provider.start(parsed.data, joinAuthorization)

      const { data: inserted, error: insertError } = await db
        .from('meeting_sessions')
        .insert({
          user_id: user.id,
          title: parsed.data.title,
          source: parsed.data.source,
          status: 'recording',
          participants: parsed.data.participants,
          tags: parsed.data.context.tags,
          capture_audio: parsed.data.capture.audio,
          capture_screen: parsed.data.capture.screen,
          capture_system_audio: parsed.data.capture.system_audio,
          mic_device_id: parsed.data.capture.mic_device_id ?? null,
          consent_confirmed: parsed.data.consent.user_confirmed_recording,
          consent_disclaimer_version: parsed.data.consent.disclaimer_version,
          usage_reservation_id: reservationId,
          metadata: {
            external_provider: shouldUseExternalProvider ? 'meetily' : 'noop',
            external_session_id: started.external_session_id,
            meeting_url: parsed.data.meeting_url ?? null,
            zoom_join_mode: joinAuthorization?.mode ?? null,
            quota_idempotency_key: quotaKey,
          },
        })
        .select('id,status,started_at')
        .single()

      if (insertError || !inserted?.id) {
        throw new Error(insertError?.message ?? 'Failed to create meeting session')
      }

      // The note exists from the moment recording starts, not from when the
      // summary lands. Otherwise there is nothing to type or draw into during
      // the meeting itself — which is exactly when a person wants to.
      //
      // Best-effort: a lecture that is recording must not stop because a note
      // could not be created. The summary path calls the same function later
      // and will create it then if this failed.
      let noteId: string | null = null
      try {
        const note = await ensureNoteForMeeting({
          db,
          userId: user.id,
          meetingId: inserted.id,
          title: parsed.data.title ?? null,
          occurredAt: inserted?.started_at ?? started.started_at ?? null,
        })
        noteId = note.id
      } catch (error) {
        console.warn('[meetings.start] could not open a note for this meeting', {
          meetingId: inserted.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }

      console.info('[meetings.start]', { code: 'MEETING_START_OK', userId: user.id, meetingId: inserted?.id ?? null })
      return NextResponse.json({
        success: true,
        code: 'MEETING_START_OK',
        data: {
          meeting_id: inserted?.id ?? null,
          note_id: noteId,
          external_session_id: started.external_session_id,
          status: inserted?.status ?? 'recording',
          started_at: inserted?.started_at ?? started.started_at,
        },
      })
    } catch (error) {
      await safelyRefundWeeklyFeatureUsage(user.id, reservationId, 'meeting_start_failed')
      throw error
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start meeting'
    console.error('[meetings.start.error]', { code: 'MEETING_START_FAILED', error: message })
    return NextResponse.json({ error: message, code: 'MEETING_START_FAILED' }, { status: 500 })
  }
}
