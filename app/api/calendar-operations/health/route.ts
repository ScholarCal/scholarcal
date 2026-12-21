import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function isAuthorized(request: Request) {
  const internalKey = process.env.INTERNAL_API_KEY
  if (internalKey && request.headers.get('x-internal-api-key') === internalKey) return true
  const cronSecret = process.env.CRON_SECRET
  return Boolean(cronSecret && request.headers.get('authorization') === `Bearer ${cronSecret}`)
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }

  const { data, error } = await (createAdminClient() as any)
    .rpc('provider_operation_scheduler_health', { p_now: new Date().toISOString() })

  if (error) {
    return NextResponse.json({
      error: error.message,
      code: 'PROVIDER_OPERATION_SCHEDULER_HEALTH_FAILED',
    }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    healthy: Boolean(data?.healthy),
    data,
  }, { status: data?.healthy ? 200 : 503 })
}
