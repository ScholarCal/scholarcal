import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { dispatchDueProviderOperations } from '@/lib/scheduling/providerOperationWorker'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  limit: z.number().int().min(1).max(100).optional().default(25),
  now_iso: z.string().datetime().optional(),
})

const SCHEDULER_ID = 'api-calendar-provider-dispatch'

function isAuthorized(request: Request) {
  const internalKey = process.env.INTERNAL_API_KEY
  if (internalKey && request.headers.get('x-internal-api-key') === internalKey) return true
  const cronSecret = process.env.CRON_SECRET
  return Boolean(cronSecret && request.headers.get('authorization') === `Bearer ${cronSecret}`)
}

async function dispatch(body: unknown) {
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({
      error: 'Validation failed',
      code: 'VALIDATION_FAILED',
      details: parsed.error.flatten(),
    }, { status: 400 })
  }

  const db = createAdminClient() as any
  const heartbeat = async (
    phase: 'started' | 'completed' | 'failed',
    metrics: Record<string, unknown> = {},
    errorMessage?: string,
  ) => {
    const { error } = await db.rpc('heartbeat_provider_operation_scheduler', {
      p_scheduler_id: SCHEDULER_ID,
      p_phase: phase,
      p_metrics: metrics,
      p_error: errorMessage ?? null,
      // Health heartbeats always use wall-clock time. The authorized now_iso
      // override exists only to make retry/backoff execution deterministic.
      p_now: new Date().toISOString(),
    })
    if (error) throw new Error(`Provider scheduler heartbeat failed: ${error.message}`)
  }

  try {
    await heartbeat('started')
    const data = await dispatchDueProviderOperations({
      db,
      workerId: SCHEDULER_ID,
      limit: parsed.data.limit,
      now: parsed.data.now_iso ? new Date(parsed.data.now_iso) : new Date(),
    })
    await heartbeat('completed', data)
    return NextResponse.json({ success: true, code: 'DISPATCH_COMPLETED', data })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Provider operation dispatch failed'
    await heartbeat('failed', {}, message).catch(() => undefined)
    return NextResponse.json({
      error: message,
      code: 'DISPATCH_FAILED',
    }, { status: 500 })
  }
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }
  return dispatch({})
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }
  const rawBody = await request.text()
  if (!rawBody.trim()) return dispatch({})
  try {
    return dispatch(JSON.parse(rawBody))
  } catch {
    return NextResponse.json({ error: 'Malformed JSON', code: 'MALFORMED_JSON' }, { status: 400 })
  }
}
