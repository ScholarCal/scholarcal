import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUserIdUseGmailInbox, stripRestrictedGmailScopes } from '@/lib/integrations/inboxAccess'
import { googleAgentClientCredentials } from '@/lib/integrations/googleMcp/config'
import { matchesConnectedGoogleAccount } from '@/lib/integrations/googleMcp/account'
import { SupabaseGoogleAgentGrantRepository } from '@/lib/integrations/googleMcp/agentGrant'

export const dynamic = 'force-dynamic'

const STATE_COOKIE = 'google_agent_oauth_state'

/** Stores the owner's grant to the agent OAuth client (SEC-015). */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const providerError = searchParams.get('error')

  const cookieStore = await cookies()
  const storedState = cookieStore.get(STATE_COOKIE)?.value
  cookieStore.set(STATE_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 0, path: '/' })
  // Unlike the calendar callback, a mismatch is never waved through in dev:
  // this grant lets an AI act on the owner's calendar and mail.
  if (!state || !storedState || storedState !== state) {
    return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin).replace(/\/$/, '')
  const settingsUrl = `${appOrigin}/settings?tab=integrations`
  if (providerError || !code) return NextResponse.redirect(`${settingsUrl}&google_agent=declined`)

  const credentials = googleAgentClientCredentials()
  if (!credentials) return NextResponse.json({ error: 'Google agent OAuth client not configured' }, { status: 500 })

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      redirect_uri: `${appOrigin}/api/integrations/google/agent/callback`,
      grant_type: 'authorization_code',
    }),
  })
  if (!tokenRes.ok) {
    console.error('[google/agent/callback] token exchange failed', tokenRes.status)
    return NextResponse.redirect(`${settingsUrl}&google_agent=error`)
  }
  const token = await tokenRes.json() as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string }
  let scopes = (token.scope ?? '').split(/[\s,]+/).filter(Boolean)
  if (!(await canUserIdUseGmailInbox(supabase, user.id, user.email ?? null))) scopes = stripRestrictedGmailScopes(scopes)

  const admin = createAdminClient()
  const sameAccount = token.access_token
    && await matchesConnectedGoogleAccount(admin, user.id, token.access_token).catch(() => null)
  if (sameAccount === null || !token.access_token) return NextResponse.redirect(`${settingsUrl}&google_agent=error`)
  if (!sameAccount) return NextResponse.redirect(`${settingsUrl}&google_agent=account_mismatch`)
  const grants = new SupabaseGoogleAgentGrantRepository(admin)
  await grants.save({
    userId: user.id,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    tokenExpiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null,
    scopes,
    status: 'active',
  })
  return NextResponse.redirect(`${settingsUrl}&google_agent=connected`)
}
