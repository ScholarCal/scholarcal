import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { canUseGmailInbox } from '@/lib/integrations/inboxAccess'
import { GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE, GOOGLE_MAIL_READ_SCOPE } from '@/lib/integrations/scopeCheck'
import { googleAgentClientCredentials } from '@/lib/integrations/googleMcp/config'

export const dynamic = 'force-dynamic'

const GOOGLE_AGENT_STATE_COOKIE = 'google_agent_oauth_state'

/**
 * Starts the owner's consent for ScholarCal's agent OAuth client (SEC-015).
 *
 * Scopes are the least Ask ScholarCal needs through Google's MCP servers:
 * Calendar always, and Gmail read + label only for inbox-beta users (SEC-009).
 * No send scope: AI-written mail is held for the owner's Send click and goes
 * out on the ordinary client as the owner's own act (SEC-013).
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const credentials = googleAgentClientCredentials()
  if (!credentials) return NextResponse.json({ error: 'Google agent OAuth client not configured' }, { status: 500 })

  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const state = crypto.randomUUID()
  const cookieStore = await cookies()
  cookieStore.set(GOOGLE_AGENT_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  const scopes = [GOOGLE_CALENDAR_SCOPE, 'openid', 'email']
  if (canUseGmailInbox(user)) scopes.push(GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE)

  const params = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: `${appBaseUrl.replace(/\/$/, '')}/api/integrations/google/agent/callback`,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  })
  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302)
}
