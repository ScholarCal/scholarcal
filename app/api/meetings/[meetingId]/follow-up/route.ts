import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { getGoogleConnection, ensureFreshToken, sendGmail } from '@/lib/integrations/google'
import { hasGmailScope } from '@/lib/integrations/scopeCheck'
import { renderFollowUpEmail } from '@/lib/meetings/followUpEmail'

const followUpSchema = z.object({
  action: z.enum(['draft', 'send']),
  body: z.string().min(1),
  subject: z.string().min(1).optional(),
  to: z.array(z.string().email()).optional(),
  cc: z.array(z.string().email()).optional(),
  bcc: z.array(z.string().email()).optional(),
  confirm_send: z.boolean().optional(),
})

export const dynamic = 'force-dynamic'

// Where the user lands after re-granting Gmail permission.
const MAIL_RECONNECT_URL = '/api/integrations/google/connect?scope=mail&return_to=%2Fmeetings'

function gmailScopeRequired() {
  return NextResponse.json({
    error: 'Gmail send permission is missing. Grant it, then send again.',
    code: 'GOOGLE_SCOPE_REQUIRED',
    provider: 'google',
    reconnectUrl: MAIL_RECONNECT_URL,
  }, { status: 403 })
}

function googleReconnectRequired() {
  return NextResponse.json({
    error: 'Your Google connection expired. Reconnect Google, then send again.',
    code: 'GOOGLE_RECONNECT_REQUIRED',
    provider: 'google',
    reconnectUrl: MAIL_RECONNECT_URL,
  }, { status: 401 })
}

/**
 * Store follow-up fields on the meeting's summary row without touching the
 * summary itself. The previous upsert had no conflict target and wrote
 * summary_markdown: '' — it either failed silently on the meeting_id unique
 * key or would have blanked the summary.
 */
async function saveFollowUpFields(db: any, meetingId: string, userId: string, fields: Record<string, unknown>) {
  const { data: updated, error: updateError } = await db
    .from('meeting_summaries')
    .update(fields)
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .select('id')
  if (updateError) throw new Error(updateError.message)
  if (Array.isArray(updated) && updated.length > 0) return

  const { error: insertError } = await db
    .from('meeting_summaries')
    .insert({ meeting_id: meetingId, user_id: userId, summary_markdown: '', ...fields })
  if (insertError) throw new Error(insertError.message)
}

export async function POST(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  try {
    const { meetingId } = await params
    if (!isMeetingsV1Enabled()) {
      return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })
    }

    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const parsed = followUpSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
    }

    const db = supabase as any
    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id,user_id,title')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) {
      return NextResponse.json({ error: meetingError.message, code: 'MEETING_LOOKUP_FAILED' }, { status: 500 })
    }
    if (!meeting) {
      return NextResponse.json({ error: 'Meeting not found', code: 'MEETING_NOT_FOUND' }, { status: 404 })
    }

    if (parsed.data.action === 'draft') {
      await saveFollowUpFields(db, meeting.id, user.id, { follow_up_email_draft: parsed.data.body })
      console.info('[meetings.followup.draft]', { meetingId: meeting.id, userId: user.id, code: 'MEETING_FOLLOWUP_DRAFTED' })
      return NextResponse.json({ success: true, code: 'MEETING_FOLLOWUP_DRAFTED' })
    }

    if (!parsed.data.confirm_send) {
      return NextResponse.json({ error: 'Confirm send required', code: 'SEND_CONFIRMATION_REQUIRED' }, { status: 400 })
    }

    const to = parsed.data.to ?? []
    if (to.length === 0) {
      return NextResponse.json({ error: 'At least one recipient is required', code: 'RECIPIENT_REQUIRED' }, { status: 400 })
    }

    const connection = await getGoogleConnection(supabase as any, user.id)
    if (!connection) {
      return NextResponse.json({
        error: 'Connect Google to send follow-ups from Gmail.',
        code: 'GOOGLE_CONNECTION_REQUIRED',
        provider: 'google',
        reconnectUrl: MAIL_RECONNECT_URL,
      }, { status: 400 })
    }

    // Check the granted scopes before calling Gmail: a calendar-only grant
    // used to surface as a raw 500 with no way to fix it from the app.
    const { data: integration } = await db
      .from('calendar_integrations')
      .select('scopes')
      .eq('user_id', user.id)
      .eq('provider', 'google')
      .maybeSingle()
    if (!hasGmailScope(integration?.scopes ?? null)) {
      return gmailScopeRequired()
    }

    // The body is the meeting summary in markdown; send it as clean text + HTML.
    const rendered = renderFollowUpEmail(parsed.data.body)
    const payload = {
      to,
      cc: parsed.data.cc,
      bcc: parsed.data.bcc,
      subject: parsed.data.subject ?? `Follow-up: ${meeting.title}`,
      body: rendered.text,
      bodyHtml: rendered.html,
      replyTo: user.email ?? undefined,
    }

    let sendResult: Awaited<ReturnType<typeof sendGmail>>
    try {
      let fresh = await ensureFreshToken(supabase as any, connection)
      try {
        sendResult = await sendGmail(fresh, payload)
      } catch (err) {
        if (!(err instanceof Error) || err.message !== 'GOOGLE_AUTH_EXPIRED') throw err
        fresh = await ensureFreshToken(supabase as any, { ...fresh, tokenExpiresAt: null })
        sendResult = await sendGmail(fresh, payload)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      if (message === 'GOOGLE_AUTH_EXPIRED') return googleReconnectRequired()
      if (message === 'GOOGLE_MAIL_SCOPE_MISSING') return gmailScopeRequired()
      throw err
    }

    await saveFollowUpFields(db, meeting.id, user.id, {
      follow_up_email_draft: parsed.data.body,
      follow_up_message_id: sendResult.messageId,
      follow_up_thread_id: sendResult.threadId,
    }).catch((error: unknown) => {
      // The email went out; failing the request now would invite a resend.
      console.error('[meetings.followup.persist_failed]', { meetingId: meeting.id, error: error instanceof Error ? error.message : String(error) })
    })

    await db.from('audit_events').insert({
      user_id: user.id,
      event_type: 'EMAIL_SENT',
      entity_type: 'meeting_session',
      entity_id: meeting.id,
      metadata: {
        source: 'meetings_follow_up',
        gmail_message_id: sendResult.messageId,
        gmail_thread_id: sendResult.threadId,
        recipients: to,
      },
    })

    console.info('[meetings.followup.send]', { meetingId: meeting.id, userId: user.id, messageId: sendResult.messageId, threadId: sendResult.threadId, code: 'MEETING_FOLLOWUP_SENT' })

    return NextResponse.json({ success: true, code: 'MEETING_FOLLOWUP_SENT', data: { message_id: sendResult.messageId, thread_id: sendResult.threadId } })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to process follow-up'
    console.error('[meetings.followup.error]', { code: 'MEETING_FOLLOWUP_FAILED', error: message })
    return NextResponse.json({ error: 'Could not send the follow-up. Please try again.', code: 'MEETING_FOLLOWUP_FAILED' }, { status: 500 })
  }
}
