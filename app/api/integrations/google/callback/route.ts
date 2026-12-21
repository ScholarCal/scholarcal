import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { cookies } from 'next/headers'
import { runGoogleSync } from '@/lib/integrations/googleSyncWorker'
import { persistGoogleOAuthConnection } from '@/lib/integrations/googleConnection'
import { createAdminClient } from '@/lib/supabase/admin'
import { canUserIdUseGmailInbox, stripRestrictedGmailScopes } from '@/lib/integrations/inboxAccess'
import { OAUTH_RETURN_TO_COOKIE, sanitizeReturnTo, withConnectedFlag } from '@/lib/integrations/oauthReturnTo'
import {
  buildNativeOAuthResultUrl,
  consumeNativeOAuthState,
  isNativeOAuthState,
  type NativeOAuthState,
} from '@/lib/integrations/nativeOAuthState'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const providerError = searchParams.get('error')

  if (!state) {
    return NextResponse.json(
      { error: 'Missing state parameter' },
      { status: 400 }
    )
  }

  let supabase
  let userId: string
  let userEmail: string | null = null
  let nativeHandoff: NativeOAuthState | null = null

  if (isNativeOAuthState(state)) {
    const admin = createAdminClient()
    nativeHandoff = await consumeNativeOAuthState(admin, state, 'google')
    if (!nativeHandoff) {
      return NextResponse.json({ error: 'Invalid or expired native OAuth state' }, { status: 400 })
    }
    supabase = admin
    userId = nativeHandoff.userId
  } else {
    // Browser flow: validate the HttpOnly state cookie before touching auth.
    const cookieStore = await cookies()
    const storedState = cookieStore.get('google_oauth_state')?.value

    if (!storedState || storedState !== state) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json(
          { error: 'Invalid OAuth state — possible CSRF' },
          { status: 400 }
        )
      }
      console.warn('[google/callback] state mismatch (dev mode, continuing). stored:', storedState, 'received:', state)
    }

    cookieStore.set('google_oauth_state', '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 0,
      path: '/',
    })

    supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    userId = user.id
    userEmail = user.email ?? null
  }

  if (providerError || !code) {
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error',
        error: providerError || 'missing_code',
      }))
    }
    return NextResponse.json({ error: providerError || 'Missing authorization code' }, { status: 400 })
  }

  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const redirectUri = `${appOrigin.replace(/\/$/, '')}/api/integrations/google/callback`

  if (!clientId || !clientSecret) {
    return NextResponse.json(
      { error: 'Google OAuth not configured' },
      { status: 500 }
    )
  }

  // STEP 2 — Exchange code for tokens
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })

  if (!tokenRes.ok) {
    const detail = await tokenRes.text()
    console.error('[google/callback] token exchange failed', detail)
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error', error: 'token_exchange_failed',
      }))
    }
    return NextResponse.json(
      { error: 'Failed to exchange authorization code' },
      { status: 502 }
    )
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
    scope: string
  }

  // Restricted Gmail scopes are limited to the inbox beta allowlist (SEC-009).
  // The connect flows never request them for other users, but the consent URL
  // can be edited client-side, so don't record such a grant as usable either.
  const grantedScope = tokenData.scope && !(await canUserIdUseGmailInbox(supabase, userId, userEmail))
    ? stripRestrictedGmailScopes(tokenData.scope.split(/[\s,]+/).filter(Boolean)).join(' ')
    : tokenData.scope

  // STEP 3 — Persist to calendar_integrations via shared Google OAuth persistence path
  try {
    await persistGoogleOAuthConnection(supabase, {
      userId,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: tokenData.expires_in > 0 ? Math.floor(Date.now() / 1000) + tokenData.expires_in : undefined,
      scope: grantedScope,
    })
  } catch (upsertError) {
    console.error('[google/callback] upsert failed', upsertError)
    return NextResponse.json(
      { error: 'Failed to save Google connection' },
      { status: 500 }
    )
  }

  // STEP 4 — Trigger initial sync (fire and forget)
  runGoogleSync(supabase, userId).catch((err) => {
    console.error('[google/callback] initial sync failed', err)
  })

  // STEP 5 — Redirect to app
  if (nativeHandoff) {
    return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, { status: 'connected' }))
  }
  const origin = new URL(request.url).origin
  const cookieStore = await cookies()
  const returnTo = sanitizeReturnTo(cookieStore.get(OAUTH_RETURN_TO_COOKIE)?.value)
  if (returnTo) {
    cookieStore.set(OAUTH_RETURN_TO_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 0, path: '/' })
  }
  return NextResponse.redirect(new URL(withConnectedFlag(returnTo ?? '/dashboard', 'google'), origin), 302)
}
