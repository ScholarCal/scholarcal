import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { zoomRedirectUri } from '@/lib/integrations/zoom'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!process.env.ZOOM_CLIENT_ID) return NextResponse.json({ error: 'Zoom OAuth not configured' }, { status: 500 })

  const state = crypto.randomUUID()
  const redirectUri = zoomRedirectUri(new URL(request.url).origin)
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.ZOOM_CLIENT_ID,
    redirect_uri: redirectUri,
    state,
  })
  const response = NextResponse.redirect(`https://zoom.us/oauth/authorize?${params.toString()}`, 302)
  response.cookies.set('zoom_oauth_state', state, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 600, path: '/',
  })
  return response
}
