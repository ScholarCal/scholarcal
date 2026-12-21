import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { getGoogleConnection, ensureFreshToken as ensureFreshGoogleToken, createGmailDraft } from '@/lib/integrations/google'
import { getMicrosoftConnection, ensureFreshToken as ensureFreshMsToken, createMicrosoftDraft } from '@/lib/integrations/microsoft'
import { hasGmailDraftScope, hasMicrosoftDraftScope } from '@/lib/integrations/scopeCheck'
import { AgentMailSignature } from '@/lib/mail/AgentMailSignature'

export const dynamic = 'force-dynamic'

const draftMailSchema = z.object({
  provider: z.enum(['google', 'microsoft']),
  to: z.array(z.string().email()).min(1),
  cc: z.array(z.string().email()).optional().default([]),
  bcc: z.array(z.string().email()).optional().default([]),
  subject: z.string().min(1),
  body: z.string().min(1),
  attachments: z
    .array(z.object({
      filename: z.string().min(1),
      mimeType: z.string().min(1),
      contentBase64: z.string().min(1),
    }))
    .max(10)
    .optional(),
})

const MAX_ATTACHMENTS_BYTES = 20 * 1024 * 1024

function googleReconnectResponse() {
  return NextResponse.json(
    {
      error: 'auth_reconnect_required',
      provider: 'google',
      upgradeUrl: '/api/integrations/google/connect?scope=mail',
      message: 'Your Gmail connection expired. Please reconnect Gmail, then try saving the draft again.',
    },
    { status: 401 }
  )
}

function microsoftReconnectResponse() {
  return NextResponse.json(
    {
      error: 'auth_reconnect_required',
      provider: 'microsoft',
      upgradeUrl: '/api/integrations/microsoft/connect?scope=mail',
      message: 'Your Outlook connection expired. Please reconnect Outlook, then try saving the draft again.',
    },
    { status: 401 }
  )
}

export async function POST(req: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = draftMailSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const { provider, to, cc, bcc, subject, body: mailBody, attachments } = parsed.data
  // One class owns the attribution and the sign-off, so this route cannot
  // drift from the agent-initiated senders the way it had.
  const attributedBody = AgentMailSignature.forAuthUser(user).sign(mailBody)

  if (attachments && attachments.length > 0) {
    const totalBytes = attachments.reduce((sum, a) => sum + Math.ceil((a.contentBase64.length * 3) / 4), 0)
    if (totalBytes > MAX_ATTACHMENTS_BYTES) {
      return NextResponse.json({ error: 'Attachments exceed the 20MB limit.' }, { status: 413 })
    }
  }

  if (provider === 'google') {
    const connection = await getGoogleConnection(supabase, user.id)
    if (!connection) {
      return NextResponse.json(
        { error: 'no_connection', provider, message: 'No Google connection found' },
        { status: 404 }
      )
    }

    const { data: row } = await supabase
      .from('calendar_integrations')
      .select('scopes')
      .eq('user_id', user.id)
      .eq('provider', 'google')
      .maybeSingle()

    if (!hasGmailDraftScope(row?.scopes ?? null)) {
      return NextResponse.json(
        {
          error: 'scope_required',
          provider: 'google',
          upgradeUrl: '/api/integrations/google/connect?scope=mail',
          message: 'Gmail draft permission required. Please reconnect with mail compose scope.',
        },
        { status: 403 }
      )
    }

    let fresh: Awaited<ReturnType<typeof ensureFreshGoogleToken>>
    try {
      fresh = await ensureFreshGoogleToken(supabase, connection)
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        return googleReconnectResponse()
      }
      const msg = err instanceof Error ? err.message : 'Unknown error'
      return NextResponse.json({ error: 'gmail_draft_failed', message: msg }, { status: 502 })
    }

    try {
      const result = await createGmailDraft(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
      return NextResponse.json({ success: true, provider: 'google', ...result })
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        try {
          fresh = await ensureFreshGoogleToken(supabase, { ...fresh, tokenExpiresAt: null })
          const result = await createGmailDraft(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
          return NextResponse.json({ success: true, provider: 'google', ...result })
        } catch (retryErr: unknown) {
          if (retryErr instanceof Error && retryErr.message === 'GOOGLE_AUTH_EXPIRED') {
            return googleReconnectResponse()
          }
          const msg = retryErr instanceof Error ? retryErr.message : 'Unknown error'
          return NextResponse.json({ error: 'gmail_draft_failed', message: msg }, { status: 502 })
        }
      }
      if (err instanceof Error && err.message === 'GOOGLE_MAIL_SCOPE_MISSING') {
        return NextResponse.json({
          error: 'scope_required',
          provider: 'google',
          upgradeUrl: '/api/integrations/google/connect?scope=mail',
          message: 'Gmail draft permission required. Please reconnect with mail compose scope.',
        }, { status: 403 })
      }
      const msg = err instanceof Error ? err.message : 'Unknown error'
      return NextResponse.json({ error: 'gmail_draft_failed', message: msg }, { status: 502 })
    }
  }

  const connection = await getMicrosoftConnection(supabase, user.id)
  if (!connection) {
    return NextResponse.json(
      { error: 'no_connection', provider, message: 'No Microsoft connection found' },
      { status: 404 }
    )
  }

  const { data: row } = await supabase
    .from('calendar_integrations')
    .select('scopes')
    .eq('user_id', user.id)
    .eq('provider', 'microsoft')
    .maybeSingle()

  if (!hasMicrosoftDraftScope(row?.scopes ?? null)) {
    return NextResponse.json(
      {
        error: 'scope_required',
        provider: 'microsoft',
        upgradeUrl: '/api/integrations/microsoft/connect?scope=mail',
        message: 'Outlook draft permission required. Please reconnect with mail draft scope.',
      },
      { status: 403 }
    )
  }

  let fresh: Awaited<ReturnType<typeof ensureFreshMsToken>>
  try {
    fresh = await ensureFreshMsToken(supabase, connection)
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'MICROSOFT_AUTH_EXPIRED') {
      return microsoftReconnectResponse()
    }
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: 'outlook_draft_failed', message: msg }, { status: 502 })
  }

  try {
    const result = await createMicrosoftDraft(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
    return NextResponse.json({ success: true, provider: 'microsoft', ...result })
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'MICROSOFT_AUTH_EXPIRED') {
      try {
        fresh = await ensureFreshMsToken(supabase, { ...fresh, tokenExpiresAt: null })
        const result = await createMicrosoftDraft(fresh, { to, cc, bcc, subject, body: attributedBody, attachments })
        return NextResponse.json({ success: true, provider: 'microsoft', ...result })
      } catch (retryErr: unknown) {
        if (retryErr instanceof Error && retryErr.message === 'MICROSOFT_AUTH_EXPIRED') {
          return microsoftReconnectResponse()
        }
        const msg = retryErr instanceof Error ? retryErr.message : 'Unknown error'
        return NextResponse.json({ error: 'outlook_draft_failed', message: msg }, { status: 502 })
      }
    }
    if (err instanceof Error && err.message === 'MICROSOFT_PERMISSION_DENIED') {
      return NextResponse.json({
        error: 'scope_required',
        provider: 'microsoft',
        upgradeUrl: '/api/integrations/microsoft/connect?scope=mail',
        message: 'Outlook draft permission required. Please reconnect with mail draft scope.',
      }, { status: 403 })
    }
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: 'outlook_draft_failed', message: msg }, { status: 502 })
  }
}
