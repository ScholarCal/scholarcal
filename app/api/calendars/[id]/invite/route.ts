import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { deliverSharedCalendarInvitationEmail } from '@/lib/sharedCalendars/invitationEmail'

export const dynamic = 'force-dynamic'

const inviteSchema = z.object({
  kind: z.enum(['email', 'link']).default('email'),
  email: z.string().email().optional(),
  role: z.enum(['editor', 'viewer']).default('viewer'),
}).superRefine((value, context) => {
  if (value.kind === 'email' && !value.email) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['email'], message: 'Email is required' })
  }
})

function invitationErrorStatus(code?: string) {
  if (code === '42501') return 403
  if (code === '22023') return 400
  if (code === '23505') return 409
  return 500
}

function inviterDisplayName(user: { email?: string | null; user_metadata?: Record<string, unknown> }): string {
  const metadata = user.user_metadata ?? {}
  const candidates = [metadata.full_name, metadata.name, metadata.display_name]
  const named = candidates.find((value) => typeof value === 'string' && value.trim().length > 0)
  if (typeof named === 'string') return named.trim()
  return user.email?.split('@')[0] || 'Someone'
}

/**
 * PROTECTED SURFACE — invitations are opaque, expiring, and server-role-bound.
 * Invariant: no caller-controlled join URL may grant a role or create a placeholder member.
 * Governing requirements: SHR-003..005 (docs/spec/agents-contacts.md)
 * Regression tests: app/api/calendars/sharedCalendarStability.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  // Identification only. Bearer first, cookies as fallback, because the phone
  // sends a token and no cookies. The invariant above is untouched: the role
  // and the token still come from the RPC, never from the caller.
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = inviteSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString()
  const { data: invitationResult, error: insertError } = await (supabase as any).rpc(
    'create_shared_calendar_invitation',
    {
      p_calendar_id: calendarId,
      p_role: parsed.data.role,
      p_invited_email: parsed.data.kind === 'email' ? parsed.data.email?.trim().toLowerCase() : null,
      p_expires_at: expiresAt,
    },
  )

  if (insertError) {
    console.error('[shared-calendars.invite]', {
      userId: user.id,
      calendarId,
      code: insertError.code,
      message: insertError.message,
    })
    return NextResponse.json({
      error: insertError.code === '23505' ? 'That person already has a pending invitation.' : insertError.message,
      code: 'SHARED_CALENDAR_INVITE_FAILED',
    }, { status: invitationErrorStatus(insertError.code) })
  }

  const invitation = Array.isArray(invitationResult) ? invitationResult[0] : invitationResult
  if (!invitation?.token) {
    return NextResponse.json({
      error: 'Invitation token was not created.',
      code: 'SHARED_CALENDAR_INVITE_FAILED',
    }, { status: 500 })
  }

  const origin = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const joinUrl = `${origin}/join/${encodeURIComponent(invitation.token)}`
  let delivery:
    | { status: 'not_requested'; provider: null }
    | { status: 'sent'; provider: 'google' | 'microsoft' }
    | { status: 'not_connected' | 'failed'; provider: null }
    = { status: 'not_requested', provider: null }

  if (parsed.data.kind === 'email' && parsed.data.email) {
    const { data: calendar } = await (supabase as any).from('shared_calendars')
      .select('name')
      .eq('id', calendarId)
      .eq('owner_id', user.id)
      .maybeSingle()
    try {
      delivery = await deliverSharedCalendarInvitationEmail({
        db: supabase as any,
        userId: user.id,
        to: parsed.data.email.trim().toLowerCase(),
        inviterName: inviterDisplayName(user),
        calendarName: calendar?.name?.trim() || 'Shared calendar',
        role: parsed.data.role,
        joinUrl,
      })
    } catch (error) {
      console.error('[shared-calendars.invite.email_failed]', {
        userId: user.id,
        calendarId,
        invitationId: invitation.id,
        error: error instanceof Error ? error.message : String(error),
      })
      delivery = { status: 'failed', provider: null }
    }
  }

  return NextResponse.json({
    invitation: {
      id: invitation.id,
      role: invitation.role,
      invited_email: invitation.invited_email,
      expires_at: invitation.expires_at,
      join_url: joinUrl,
    },
    delivery,
  }, { status: 201 })
}

/**
 * DELETE — withdraw an invitation that has not been accepted.
 *
 * PROTECTED SURFACE — the counterpart to issuing one. The invitation is marked
 * declined rather than deleted, so a link already sitting in somebody's inbox
 * stops working while the record that it was issued survives. Only the owner
 * may revoke, enforced in `revoke_shared_calendar_invitation`.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase } = auth

  const invitationId = new URL(request.url).searchParams.get('invitationId')
  if (!invitationId) {
    return NextResponse.json({ error: 'invitationId is required' }, { status: 400 })
  }

  const { error } = await (supabase as any).rpc('revoke_shared_calendar_invitation', {
    p_calendar_id: calendarId,
    p_invitation_id: invitationId,
  })
  if (error) {
    // P0002 covers consumed, already revoked, and never-belonged-here alike, so
    // a revoke cannot be used to learn which invitations exist.
    const status = error.code === 'P0002' ? 404 : error.code === '28000' ? 401 : 500
    return NextResponse.json(
      { error: error.message, code: 'SHARED_CALENDAR_INVITATION_REVOKE_FAILED' },
      { status },
    )
  }

  return NextResponse.json({ success: true })
}
