import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  buildNativeProviderAuthorizationUrl,
  resolveNativeOAuthScopes,
} from '@/lib/integrations/nativeOAuthAuthorization'
import { createNativeOAuthState } from '@/lib/integrations/nativeOAuthState'
import { canUseGmailInbox } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

const requestSchema = z.object({
  provider: z.enum(['google', 'microsoft']),
  capability: z.enum(['calendar', 'mail', 'inbox']).optional().default('calendar'),
})

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid native OAuth request' }, { status: 400 })
  }

  const { provider, capability } = parsed.data
  const clientId = provider === 'google'
    ? process.env.GOOGLE_CLIENT_ID
    : process.env.MICROSOFT_CLIENT_ID
  const appOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://scholarcal.com'
  const redirectUri = `${appOrigin.replace(/\/$/, '')}/api/integrations/${provider}/callback`

  if (!clientId) {
    return NextResponse.json({ error: `${provider} OAuth is not configured` }, { status: 503 })
  }

  const { data: connection } = await auth.supabase
    .from('calendar_integrations')
    .select('scopes')
    .eq('user_id', auth.user.id)
    .eq('provider', provider)
    .maybeSingle()

  const scopes = resolveNativeOAuthScopes(provider, capability, connection?.scopes ?? [], {
    allowRestrictedGmailScopes: canUseGmailInbox(auth.user),
  })
  const state = await createNativeOAuthState(createAdminClient(), {
    userId: auth.user.id,
    provider,
    requestedScopes: scopes,
  })

  return NextResponse.json({
    authorizationUrl: buildNativeProviderAuthorizationUrl({
      provider,
      clientId,
      redirectUri,
      state,
      scopes,
    }),
  })
}
