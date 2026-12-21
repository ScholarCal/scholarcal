import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { heldEmailDesk } from '@/lib/mail/heldEmails'

export const dynamic = 'force-dynamic'

/**
 * AI-written emails waiting for the owner's Send click (SEC-013).
 * Signed-in owners only: an API key is refused, so no agent can read or
 * release the mail it is waiting on.
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth || auth.authMode === 'api_key') return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const emails = await heldEmailDesk().pending(auth.user.id)
  return NextResponse.json({
    emails: emails.map((email) => ({
      id: email.id,
      source: email.source,
      provider: email.provider,
      to: email.to,
      cc: email.cc,
      bcc: email.bcc,
      subject: email.subject,
      body: email.body,
      error: email.error,
      created_at: email.createdAt,
      expires_at: email.expiresAt,
    })),
  })
}
