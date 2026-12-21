import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'
import { runTriagePipeline } from '@/lib/inbox/triagePipeline'
import { checkFeatureAccess } from '@/lib/billing/gates'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inbox/triage — trigger email triage for current user
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canUseGmailInbox(user)) return NextResponse.json(inboxBetaResponseBody(), { status: 403 })

  let llmBudget: number
  try {
    const tier = await resolveFreshBillingTier(user.id)
    const llmAccess = checkFeatureAccess(tier, 'inbox_triage_llm')
    llmBudget = llmAccess.allowed ? (llmAccess.remaining ?? 10) : 0
  } catch {
    return NextResponse.json(
      { error: 'Subscription access could not be verified', code: 'ENTITLEMENT_UNAVAILABLE' },
      { status: 503 },
    )
  }

  const result = await runTriagePipeline(supabase, user.id, {
    batchSize: 50,
    llmBudget: Math.min(llmBudget, 10),
  })

  return NextResponse.json(result)
}
