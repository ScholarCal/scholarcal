import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'
import { runGmailInboxSync } from '@/lib/integrations/gmailInboxSyncWorker'
import { runOutlookInboxSync } from '@/lib/integrations/outlookInboxSyncWorker'
import { checkFeatureAccess } from '@/lib/billing/gates'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inbox/sync — trigger inbox sync for user
 * Body: { provider: 'google' | 'microsoft' }
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canUseGmailInbox(user)) return NextResponse.json(inboxBetaResponseBody(), { status: 403 })

  // Resolve the production provider entitlement, not the client-readable mirror.
  try {
    const tier = await resolveFreshBillingTier(user.id)
    const access = checkFeatureAccess(tier, 'gmail_clean')
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason, code: 'UPGRADE_REQUIRED' }, { status: 403 })
    }
  } catch {
    return NextResponse.json(
      { error: 'Subscription access could not be verified', code: 'ENTITLEMENT_UNAVAILABLE' },
      { status: 503 },
    )
  }

  const body = await request.json().catch(() => ({}))
  const provider = body.provider

  if (!provider || !['google', 'microsoft'].includes(provider)) {
    return NextResponse.json({ error: 'Invalid provider' }, { status: 400 })
  }

  // Find active connection
  const { data: conn } = await supabase
    .from('calendar_integrations')
    .select('id')
    .eq('user_id', user.id)
    .eq('provider', provider)
    .eq('status', 'active')
    .single()

  if (!conn) {
    return NextResponse.json({ error: `No active ${provider} connection` }, { status: 404 })
  }

  const result = provider === 'google'
    ? await runGmailInboxSync(supabase, user.id, conn.id, { email: user.email ?? null })
    : await runOutlookInboxSync(supabase, user.id, conn.id)

  const status = result.status === 'success' ? 200 : result.status === 'partial' ? 206 : 500
  return NextResponse.json(result, { status })
}
