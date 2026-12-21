import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { buildUsageReport } from '@/lib/billing/usageReport'

export const dynamic = 'force-dynamic'

// Agent-facing plan and usage report (PRC-006): tier (display name + internal
// key), each allowance with used/remaining and reset time, plan capabilities,
// and the upgrade link. Lets an agent check headroom before spending quota.
export async function GET(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  try {
    const report = await buildUsageReport({
      db: supabase as any,
      userId: auth.userId,
      origin: new URL(request.url).origin,
    })
    return NextResponse.json(report)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[public/v1/usage] report failed', message)
    if (message.startsWith('BILLING_LOOKUP_FAILED')) {
      return NextResponse.json(
        { error: 'Could not confirm your plan. Try again shortly.', code: 'BILLING_LOOKUP_FAILED' },
        { status: 503 },
      )
    }
    return NextResponse.json({ error: 'Could not load usage', code: 'USAGE_LOOKUP_FAILED' }, { status: 500 })
  }
}
