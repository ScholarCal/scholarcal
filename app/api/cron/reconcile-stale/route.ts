import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { reconcileStaleRuns } from '@/lib/maintenance/reconcileStaleRuns'

/**
 * Daily sweep that settles meeting sessions and workflows nothing is finishing.
 *
 * Both are advanced by processes that can die mid-flight — a recording tab, a
 * step dispatcher — leaving a row on whatever status it was last given with
 * nothing to revisit it. Production accumulated 33 such sessions over five
 * months, each showing in the UI as permanently in progress.
 *
 * Cross-user by definition, so it runs on the service-role client and is gated
 * on CRON_SECRET. `?dry_run=1` reports what would change without writing, which
 * is how to look at the blast radius before trusting it.
 */

export const dynamic = 'force-dynamic'

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = request.headers.get('Authorization')
  if (header === `Bearer ${secret}`) return true
  // Vercel Cron sends CRON_SECRET as the Authorization bearer; a service-role
  // caller is also allowed so the sweep can be run by hand.
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  return Boolean(serviceRoleKey && header === `Bearer ${serviceRoleKey}`)
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const dryRun = new URL(request.url).searchParams.get('dry_run') === '1'

  try {
    const report = await reconcileStaleRuns(createAdminClient(), { dryRun })
    return NextResponse.json(report)
  } catch (error) {
    console.error('Stale-run reconciliation failed:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Reconciliation failed' },
      { status: 500 },
    )
  }
}

export const POST = GET
