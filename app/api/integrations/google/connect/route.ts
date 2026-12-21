import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { googleAgentMcpMode } from '@/lib/integrations/googleMcp/config'
import { cookies } from 'next/headers'
import { OAUTH_RETURN_TO_COOKIE, sanitizeReturnTo } from '@/lib/integrations/oauthReturnTo'
import { GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_COMPOSE_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE, GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_SCOPE } from '@/lib/integrations/scopeCheck'
import { canUseGmailInbox } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const redirectUri = `${appBaseUrl}/api/integrations/google/callback`

  if (!clientId) {
    return NextResponse.json(
      { error: 'Google OAuth not configured' },
      { status: 500 }
    )
  }

  const state = crypto.randomUUID()

  const cookieStore = await cookies()
  cookieStore.set('google_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  // Build scopes — always include calendar; add gmail.send + gmail.compose if ?scope=mail,
  // and gmail.readonly + gmail.modify if ?scope=inbox. Both may be combined
  // (?scope=mail,inbox or repeated ?scope=).
  const { searchParams } = new URL(request.url)
  const requested = new Set(
    searchParams.getAll('scope').flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean),
  )
  const wantMail = requested.has('mail')
  // gmail.readonly + gmail.modify are restricted (CASA) scopes: only users on
  // the inbox beta allowlist may request them (SEC-009). Everyone else gets
  // calendar and send/compose only, even if the URL asks for scope=inbox.
  const wantInbox = requested.has('inbox') && canUseGmailInbox(user)

  // Return the user to the page that asked for the permission (e.g. the
  // meeting whose follow-up failed) instead of always landing on /dashboard.
  const returnTo = sanitizeReturnTo(searchParams.get('return_to'))
  if (returnTo) {
    cookieStore.set(OAUTH_RETURN_TO_COOKIE, returnTo, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 600,
      path: '/',
    })
  }
  const scopes = [GOOGLE_CALENDAR_SCOPE]
  if (googleAgentMcpMode() !== 'off') scopes.push('openid', 'email')
  if (wantMail) {
    scopes.push(GOOGLE_MAIL_SCOPE)
    scopes.push(GOOGLE_MAIL_COMPOSE_SCOPE)
  }
  if (wantInbox) {
    scopes.push(GOOGLE_MAIL_READ_SCOPE)
    scopes.push(GOOGLE_MAIL_MODIFY_SCOPE)
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  })

  // Incremental authorization on every connect: Google then returns the union
  // of everything already granted, so reconnecting the calendar no longer
  // drops a previously granted Gmail permission from our stored scopes.
  params.set('include_granted_scopes', 'true')

  const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`

  return NextResponse.redirect(googleAuthUrl, 302)
}
