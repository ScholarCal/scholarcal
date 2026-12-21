import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  buildMicrosoftRequestedScopes,
  serializeMicrosoftRequestedScopes,
} from '@/lib/integrations/microsoftOAuth'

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

function buildMicrosoftAuthUrl(
  state: string,
  scopes: readonly string[],
  redirectUri: string,
  forceConsent: boolean,
): string {
  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID!,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: scopes.join(' '),
    state,
    // Adding a new capability (mail) to an already-consented app: Microsoft can
    // return a token WITHOUT the new scope unless we force the consent screen.
    // Without this the mail permission is never granted and the reconnect prompt
    // loops forever.
    prompt: forceConsent ? 'consent' : 'select_account',
  })

  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!process.env.MICROSOFT_CLIENT_ID) {
    return NextResponse.json({ error: 'Microsoft OAuth not configured' }, { status: 500 })
  }

  const requestUrl = new URL(request.url)
  const externalOrigin = resolveExternalOrigin(request)
  const redirectUri = `${externalOrigin}/api/integrations/microsoft/callback`

  const { searchParams } = requestUrl
  const scopeParam = searchParams.get('scope')

  const { data: existingConnection, error: connectionError } = await supabase
    .from('calendar_integrations')
    .select('scopes')
    .eq('user_id', user.id)
    .eq('provider', 'microsoft')
    .maybeSingle()

  if (connectionError) {
    console.error('Failed to load existing Microsoft scopes:', connectionError)
    return NextResponse.json({ error: 'Unable to prepare Microsoft reconnect' }, { status: 500 })
  }

  const requestedScopes = buildMicrosoftRequestedScopes(existingConnection?.scopes, scopeParam)
  const forceConsent = scopeParam === 'mail' || scopeParam === 'inbox'

  const state = crypto.randomUUID()
  const response = NextResponse.redirect(buildMicrosoftAuthUrl(state, requestedScopes, redirectUri, forceConsent))

  response.cookies.set('microsoft_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  response.cookies.set('microsoft_oauth_origin', externalOrigin, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  response.cookies.set('microsoft_oauth_scopes', serializeMicrosoftRequestedScopes(requestedScopes), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  return response
}
