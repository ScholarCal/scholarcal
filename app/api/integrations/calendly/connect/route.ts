import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { calendlyAuthorizeUrl } from '@/lib/integrations/calendly'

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

  const clientId = process.env.CALENDLY_CLIENT_ID
  if (!clientId) {
    return NextResponse.json({ error: 'Calendly OAuth not configured' }, { status: 500 })
  }

  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const redirectUri = `${appBaseUrl}/api/integrations/calendly/callback`

  const state = crypto.randomUUID()
  const cookieStore = await cookies()
  cookieStore.set('calendly_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  })

  return NextResponse.redirect(calendlyAuthorizeUrl(clientId, redirectUri, state))
}
