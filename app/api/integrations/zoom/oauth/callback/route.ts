import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { exchangeZoomCode, fetchZoomMe, saveZoomConnection, zoomRedirectUri } from '@/lib/integrations/zoom'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const providerError = request.nextUrl.searchParams.get('error')
  const expectedState = request.cookies.get('zoom_oauth_state')?.value
  if (!state || !expectedState || state !== expectedState) {
    return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 })
  }
  if (providerError || !code) {
    return NextResponse.redirect(new URL(`/settings?zoom_error=${encodeURIComponent(providerError || 'missing_code')}`, request.url))
  }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const tokens = await exchangeZoomCode(code, zoomRedirectUri(request.nextUrl.origin))
    const profile = await fetchZoomMe(tokens.access_token)
    await saveZoomConnection(supabase as any, {
      userId: user.id,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresIn: tokens.expires_in,
      scopes: tokens.scope,
      profile,
    })
    const response = NextResponse.redirect(new URL('/settings?connected=zoom', request.url))
    response.cookies.set('zoom_oauth_state', '', { maxAge: 0, path: '/' })
    return response
  } catch (error) {
    console.error('[zoom/callback]', error instanceof Error ? error.message : error)
    return NextResponse.redirect(new URL('/settings?zoom_error=connection_failed', request.url))
  }
}
