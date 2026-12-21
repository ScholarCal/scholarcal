import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { runMicrosoftSync } from '@/lib/integrations/microsoftSyncWorker'
import {
  mergeMicrosoftStoredScopes,
  parseMicrosoftRequestedScopes,
  resolveMicrosoftRefreshToken,
} from '@/lib/integrations/microsoftOAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  buildNativeOAuthResultUrl,
  consumeNativeOAuthState,
  isNativeOAuthState,
  type NativeOAuthState,
} from '@/lib/integrations/nativeOAuthState'

function resolveExternalOrigin(request: NextRequest): string {
  const forwardedProto = request.headers.get('x-forwarded-proto')
  const forwardedHost = request.headers.get('x-forwarded-host')

  if (forwardedHost) {
    const proto = forwardedProto || 'https'
    return `${proto}://${forwardedHost}`
  }

  return new URL(request.url).origin
}

export const dynamic = 'force-dynamic'

/**
 * Common OAuth errors:
 * - AADSTS50011: Redirect URI mismatch (ensure active app host callback matches Azure app registration)
 * - AADSTS700016: App not found (verify MICROSOFT_CLIENT_ID)
 * - AADSTS70011: Invalid scope (scopes are case-sensitive)
 * - AADSTS65001: Consent required (temporarily set prompt=consent if needed)
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const error = searchParams.get('error')
  const errorDescription = searchParams.get('error_description')

  if (!state) {
    return NextResponse.json({ error: 'Missing state' }, { status: 400 })
  }

  let supabase
  let userId: string
  let storedOrigin: string | null = null
  let requestedScopes: string[]
  let nativeHandoff: NativeOAuthState | null = null

  if (isNativeOAuthState(state)) {
    const admin = createAdminClient()
    nativeHandoff = await consumeNativeOAuthState(admin, state, 'microsoft')
    if (!nativeHandoff) {
      return NextResponse.json({ error: 'Invalid or expired native OAuth state' }, { status: 400 })
    }
    supabase = admin
    userId = nativeHandoff.userId
    requestedScopes = nativeHandoff.requestedScopes
  } else {
    const storedState = request.cookies.get('microsoft_oauth_state')?.value
    storedOrigin = request.cookies.get('microsoft_oauth_origin')?.value ?? null
    requestedScopes = parseMicrosoftRequestedScopes(
      request.cookies.get('microsoft_oauth_scopes')?.value
    )
    if (!storedState || storedState !== state) {
      return NextResponse.json({ error: 'Invalid state parameter' }, { status: 400 })
    }

    supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    userId = user.id
  }

  if (error || !code) {
    console.error('Microsoft OAuth error:', error, errorDescription)
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error', error: error || 'missing_code',
      }))
    }
    return NextResponse.redirect(new URL(`/dashboard?error=microsoft_${error || 'missing_code'}`, request.url))
  }

  if (
    !process.env.MICROSOFT_CLIENT_ID ||
    !process.env.MICROSOFT_CLIENT_SECRET
  ) {
    return NextResponse.json({ error: 'Microsoft OAuth not configured' }, { status: 500 })
  }

  const externalOrigin = nativeHandoff
    ? (process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://scholarcal.com').replace(/\/$/, '')
    : resolveExternalOrigin(request)
  const redirectUri = `${externalOrigin}/api/integrations/microsoft/callback`

  const { data: existingConnection, error: existingConnectionError } = await supabase
    .from('calendar_integrations')
    .select('refresh_token, scopes')
    .eq('user_id', userId)
    .eq('provider', 'microsoft')
    .maybeSingle()

  if (existingConnectionError) {
    console.error('Failed to load existing Microsoft connection:', existingConnectionError)
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error', error: 'storage_failed',
      }))
    }
    return NextResponse.redirect(new URL('/dashboard?error=microsoft_storage_failed', request.url))
  }

  const tokenResponse = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID,
      client_secret: process.env.MICROSOFT_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      scope: requestedScopes.join(' '),
    }),
  })

  if (!tokenResponse.ok) {
    const tokenError = await tokenResponse.text()
    console.error('Microsoft token exchange failed:', tokenError)
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error', error: 'token_exchange_failed',
      }))
    }
    return NextResponse.redirect(new URL('/dashboard?error=microsoft_token_failed', request.url))
  }

  const tokens = (await tokenResponse.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
    id_token?: string
    scope?: string
  }

  let tenantId: string | null = null
  try {
    if (tokens.id_token) {
      const jwtParts = tokens.id_token.split('.')
      if (jwtParts.length !== 3) throw new Error('Invalid JWT format')
      const payload = JSON.parse(Buffer.from(jwtParts[1], 'base64').toString())
      tenantId = payload.tid ?? null
    }
  } catch {
    tenantId = null
  }

  const graphUserResponse = await fetch(
    'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName,displayName',
    { headers: { Authorization: `Bearer ${tokens.access_token}` } }
  )

  let microsoftEmail: string | null = null
  let microsoftDisplayName: string | null = null
  let microsoftUserId: string | null = null

  if (graphUserResponse.ok) {
    const graphUser = await graphUserResponse.json()
    microsoftEmail = graphUser.mail ?? graphUser.userPrincipalName ?? null
    microsoftDisplayName = graphUser.displayName ?? null
    microsoftUserId = graphUser.id ?? null
  }

  const tokenExpiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString()

  const { error: upsertError } = await supabase.from('calendar_integrations').upsert(
    {
      user_id: userId,
      provider: 'microsoft',
      // Never the ScholarCal account's own sign-in address: plenty of users
      // sign in to ScholarCal with Google, and falling back to that here
      // showed their Gmail address in the Outlook row instead of the Outlook
      // account they had just connected.
      user_email: microsoftEmail,
      access_token: tokens.access_token,
      refresh_token: resolveMicrosoftRefreshToken(
        tokens.refresh_token,
        existingConnection?.refresh_token
      ),
      token_expires_at: tokenExpiresAt,
      status: 'active',
      scopes: mergeMicrosoftStoredScopes({
        existingScopes: existingConnection?.scopes,
        requestedScopes,
        tokenResponseScope: tokens.scope,
      }),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id,provider' }
  )

  if (upsertError) {
    console.error('Failed to store Microsoft tokens:', upsertError)
    if (nativeHandoff) {
      return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, {
        status: 'error', error: 'storage_failed',
      }))
    }
    return NextResponse.redirect(new URL('/dashboard?error=microsoft_storage_failed', request.url))
  }

  if (microsoftUserId || tenantId || microsoftEmail || microsoftDisplayName) {
    await supabase
      .from('calendar_integrations')
      .update({
        provider_metadata: {
          microsoftUserId,
          tenantId,
          email: microsoftEmail,
          displayName: microsoftDisplayName,
        },
      })
      .eq('user_id', userId)
      .eq('provider', 'microsoft')
  }

  runMicrosoftSync(supabase, userId).catch((err) => {
    console.error('Initial Microsoft sync failed:', err)
  })

  if (nativeHandoff) {
    return NextResponse.redirect(buildNativeOAuthResultUrl(nativeHandoff.returnUrl, { status: 'connected' }))
  }

  // The dashboard, not '/': '/' is the marketing page, which has no app shell
  // to resume the intro in and never reads ?connected= or ?error=microsoft_*.
  const appOrigin = storedOrigin || resolveExternalOrigin(request)
  const redirectResponse = NextResponse.redirect(new URL('/dashboard?connected=microsoft', appOrigin))
  redirectResponse.cookies.set('microsoft_oauth_state', '', { maxAge: 0, path: '/' })
  redirectResponse.cookies.set('microsoft_oauth_origin', '', { maxAge: 0, path: '/' })
  redirectResponse.cookies.set('microsoft_oauth_scopes', '', { maxAge: 0, path: '/' })

  return redirectResponse
}
