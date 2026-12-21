import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { revokeZoomConnection } from '@/lib/integrations/zoom'
import { disconnectGoogle } from '@/lib/integrations/googleDisconnect'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Database } from '@/types/supabase'

// Declaring the payload as the generated Update type keeps real checking on the
// shape; the cast is only needed because the write builder degrades its
// parameter to `never` under this generated Database type.
type IntegrationPatch = Database['public']['Tables']['calendar_integrations']['Update']

export const dynamic = 'force-dynamic'

const disconnectSchema = z.object({
  provider: z.enum(['google', 'canvas', 'microsoft', 'zoom', 'caldav', 'calendly']),
})

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => ({}))
  const parsed = disconnectSchema.safeParse(body)

  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { provider } = parsed.data

  if (provider === 'google') {
    // Revoke at Google, clear tokens and delete the synced inbox copy (SEC-014).
    try {
      await disconnectGoogle(createAdminClient() as any, user.id)
      return NextResponse.json({ success: true })
    } catch (error) {
      return NextResponse.json(
        { error: 'Failed to disconnect', detail: error instanceof Error ? error.message : 'unknown error' },
        { status: 500 },
      )
    }
  }

  if (provider === 'zoom') {
    try {
      await revokeZoomConnection(supabase as any, user.id)
    } catch (error) {
      console.warn('[zoom/disconnect] remote revocation failed; clearing local credentials', error instanceof Error ? error.message : error)
    }
  }

  // Zoom keeps credentials that must be cleared locally after remote revocation;
  // the calendar providers only need their status flipped.
  const patch: IntegrationPatch = provider === 'zoom'
    ? { status: 'revoked', access_token: null, refresh_token: null, token_expires_at: null }
    : { status: 'revoked' }

  const { error } = await supabase
    .from('calendar_integrations')
    .update(patch as never)
    .eq('user_id', user.id)
    .eq('provider', provider)

  if (error) {
    return NextResponse.json(
      { error: 'Failed to disconnect', detail: error.message },
      { status: 500 }
    )
  }

  return NextResponse.json({ success: true })
}
