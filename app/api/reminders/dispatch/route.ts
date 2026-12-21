import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { dispatchRemindersSchema } from '@/lib/notifications/schema'
import { dispatchDueNotifications } from '@/lib/notifications/dispatchWorker'

export const dynamic = 'force-dynamic'

function isAuthorized(req: Request): boolean {
  const internalKey = process.env.INTERNAL_API_KEY
  if (internalKey && req.headers.get('x-internal-api-key') === internalKey) return true

  const cronSecret = process.env.CRON_SECRET
  return Boolean(cronSecret && req.headers.get('authorization') === `Bearer ${cronSecret}`)
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }
  return handleDispatch({})
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }
  const body = await request.json().catch(() => ({}))
  return handleDispatch(body)
}

async function handleDispatch(body: unknown) {
  const parsed = dispatchRemindersSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  try {
    const data = await dispatchDueNotifications({
      db: createAdminClient(),
      now: parsed.data.now_iso ? new Date(parsed.data.now_iso) : new Date(),
      limit: parsed.data.limit,
      schedulerId: 'api-reminders-dispatch',
    })
    return NextResponse.json({ success: true, code: 'DISPATCH_COMPLETED', data })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Reminder dispatch failed'
    return NextResponse.json(
      { error: message, code: 'DISPATCH_FAILED' },
      { status: 500 },
    )
  }
}
