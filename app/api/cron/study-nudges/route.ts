import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { runStudyNudgeSweep } from '@/lib/study/studyDeck'

/**
 * STD-004 hourly sweep (pg_cron `study-nudges`, minute 5). Cross-user, so it
 * runs on the service-role client and accepts only the internal key or
 * CRON_SECRET.
 */

export const dynamic = 'force-dynamic'

function authorized(request: Request): boolean {
  const internalKey = process.env.INTERNAL_API_KEY
  if (internalKey && request.headers.get('x-internal-api-key') === internalKey) return true
  const cronSecret = process.env.CRON_SECRET
  // The other pg_cron jobs (sync-subscriptions, a2a poll) send CRON_SECRET in this header.
  if (cronSecret && request.headers.get('x-internal-api-key') === cronSecret) return true
  return Boolean(cronSecret && request.headers.get('authorization') === `Bearer ${cronSecret}`)
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const summary = await runStudyNudgeSweep({ db: createAdminClient() as any })
    return NextResponse.json({ success: true, ...summary })
  } catch (error) {
    console.error('[study.nudges.sweep.error]', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Study nudge sweep failed' }, { status: 500 })
  }
}

export const POST = GET
