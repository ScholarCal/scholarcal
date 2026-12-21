import { authorized } from '@/lib/integrations/syncCronAuth'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { syncDueSubscriptions } from '@/lib/integrations/icalSubscriptions'

/**
 * Refresh subscribed calendar feeds — the Canvas .ics link, and anything else
 * pointed at ScholarCal by URL.
 *
 * There was no scheduled path at all: every sync was a user pressing a button,
 * and production had feeds last synced 167, 13 and 6 days ago while the connect
 * card promised they would "sync automatically". An assignment posted to Canvas
 * simply never arrived, and no reminder could fire for an event that was not
 * there.
 *
 * Cross-user by definition, so it runs on the service-role client — RLS on
 * `calendar_subscriptions` is `auth.uid() = user_id`, and a cron has no user —
 * and is gated on CRON_SECRET. `?dry_run=1` reports what is due without
 * fetching anything.
 *
 * Scheduled from pg_cron rather than Vercel: both Vercel cron slots are taken
 * by once-daily jobs, and this needs to run every 30 minutes. See
 * supabase/migrations/20260904130000_schedule_subscription_sync_via_vault.sql.
 */

export const dynamic = 'force-dynamic'
// A batch of feed fetches is slower than the default; the worker bounds its own
// work but a single slow feed should not kill the run.
export const maxDuration = 60

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const url = new URL(request.url)
  const dryRun = url.searchParams.get('dry_run') === '1'
  const limitParam = Number(url.searchParams.get('limit'))
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : undefined

  try {
    const summary = await syncDueSubscriptions(createAdminClient(), { dryRun, limit })
    console.info('[cron.sync-subscriptions]', { dryRun, ...summary })
    return NextResponse.json({ success: true, dry_run: dryRun, ...summary })
  } catch (error) {
    console.error('[cron.sync-subscriptions.failed]', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Subscription sync failed' },
      { status: 500 },
    )
  }
}

export const POST = GET
