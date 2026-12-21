import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/types/supabase'
import {
  exchangeCalendlyCode,
  getCalendlyUserUri,
} from '@/lib/integrations/calendly'

export const dynamic = 'force-dynamic'

type IntegrationInsert = Database['public']['Tables']['calendar_integrations']['Insert']

function settingsRedirect(request: NextRequest, params: Record<string, string>) {
  const base = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const url = new URL('/settings', base)
  url.searchParams.set('tab', 'integrations')
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return NextResponse.redirect(url)
}

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const oauthError = searchParams.get('error')

  if (oauthError) {
    return settingsRedirect(request, { calendly: 'denied' })
  }
  if (!code || !state) {
    return settingsRedirect(request, { calendly: 'invalid' })
  }

  // CSRF: the state we issued at /connect must come back unchanged.
  const cookieStore = await cookies()
  const expected = cookieStore.get('calendly_oauth_state')?.value
  cookieStore.delete('calendly_oauth_state')
  if (!expected || expected !== state) {
    return settingsRedirect(request, { calendly: 'state_mismatch' })
  }

  const clientId = process.env.CALENDLY_CLIENT_ID
  const clientSecret = process.env.CALENDLY_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    return settingsRedirect(request, { calendly: 'not_configured' })
  }

  const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  const redirectUri = `${appBaseUrl}/api/integrations/calendly/callback`

  try {
    const token = await exchangeCalendlyCode(
      { code, clientId, clientSecret, redirectUri },
      fetch,
    )

    // Every busy-times call needs the user URI, and it never changes for an
    // account — resolve it once here rather than on every availability check.
    const userUri = await getCalendlyUserUri(token.access_token)

    const row: IntegrationInsert = {
      user_id: user.id,
      user_email: user.email ?? undefined,
      provider: 'calendly',
      access_token: token.access_token,
      refresh_token: token.refresh_token ?? null,
      token_expires_at: token.expires_in
        ? new Date(Date.now() + token.expires_in * 1000).toISOString()
        : null,
      sync_cursor: userUri,
      status: 'active',
    }

    const { error: upsertError } = await supabase
      .from('calendar_integrations')
      .upsert(row as never, { onConflict: 'user_id,provider' })

    if (upsertError) {
      console.error('[calendly/callback] upsert failed', upsertError)
      return settingsRedirect(request, { calendly: 'save_failed' })
    }
  } catch (error) {
    console.error('[calendly/callback] connect failed', error)
    return settingsRedirect(request, { calendly: 'error' })
  }

  return settingsRedirect(request, { calendly: 'connected' })
}
