import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { pollOutboundA2ATasks } from '@/lib/a2a/outbound'

export const dynamic = 'force-dynamic'

/**
 * Accepts a bearer token, or the `x-internal-api-key` header that the database's
 * pg_cron jobs send. The header form exists because nothing was calling this
 * route: Vercel's two cron slots are taken by daily jobs, so polling is
 * scheduled from Postgres like the reminder and feed-sync jobs, and those send
 * their secret this way (see supabase/migrations/*_schedule_a2a_poll.sql).
 */
function authorized(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const authorization = request.headers.get('authorization')
  const internalKey = request.headers.get('x-internal-api-key')

  if (internalKey && cronSecret && internalKey === cronSecret) return true
  return Boolean(authorization && (
    (serviceRoleKey && authorization === `Bearer ${serviceRoleKey}`)
    || (cronSecret && authorization === `Bearer ${cronSecret}`)
  ))
}

async function handle(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  let limit = 20
  if (request.method === 'POST') {
    const body = await request.json().catch(() => ({}))
    if (Number.isFinite(Number(body.limit))) limit = Math.min(50, Math.max(1, Math.floor(Number(body.limit))))
  }
  try {
    const results = await pollOutboundA2ATasks(createAdminClient(), limit)
    return NextResponse.json({ processed: results.length, results })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'A2A polling failed' }, { status: 500 })
  }
}

export async function GET(request: Request) { return handle(request) }
export async function POST(request: Request) { return handle(request) }
