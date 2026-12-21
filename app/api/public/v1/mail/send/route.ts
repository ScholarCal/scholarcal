import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { sendMailSchema } from '@/lib/mail/sendUserMail'
import { HeldEmailLimitError, heldEmailDesk } from '@/lib/mail/heldEmails'

export const dynamic = 'force-dynamic'

// Agent-facing send: an agent with the owner's key writes one email for the
// owner's connected Gmail or Outlook. The email is held, not sent (SEC-013,
// API-007): the owner sees it whole in ScholarCal and presses Send, which runs
// the same sendUserMail service as the session route, so billing gate, scope
// checks, token refresh, agent-identity signature and audit row are identical.
export async function POST(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = sendMailSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  // Held emails carry no files yet; refusing is better than sending without them.
  if (parsed.data.attachments && parsed.data.attachments.length > 0) {
    return NextResponse.json({
      error: 'attachments_not_supported',
      message: 'Emails an agent writes wait for the owner to press Send in ScholarCal, and those cannot carry attachments yet. Send without attachments, or ask the owner to send it themselves.',
    }, { status: 422 })
  }

  const { provider, to, cc, bcc, subject, body: mailBody } = parsed.data
  let held
  try {
    held = await heldEmailDesk().hold(auth.userId, 'public_api_agent', {
      provider, to, cc, bcc, subject, body: mailBody,
      context: { kind: 'public_api' },
    })
  } catch (error) {
    if (error instanceof HeldEmailLimitError) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: 429 })
    }
    throw error
  }
  return NextResponse.json({
    status: 'held',
    held_email_id: held.id,
    message: 'Waiting for the account owner to press Send in ScholarCal. Nothing has been sent yet.',
  }, { status: 202 })
}
