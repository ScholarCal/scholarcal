import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { enqueueReminderSchema } from '@/lib/notifications/schema'

export const dynamic = 'force-dynamic'

function isAuthorized(req: Request): boolean {
  const expected = process.env.INTERNAL_API_KEY
  if (!expected) return false
  return req.headers.get('x-internal-api-key') === expected
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED_INTERNAL' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = enqueueReminderSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const supabase = createAdminClient()
  const payload = parsed.data

  const { error } = await (supabase as any)
    .from('notification_queue')
    .insert({
      user_id: payload.user_id,
      entity_type: payload.entity_type,
      entity_id: payload.entity_id,
      channel: payload.channel,
      title: payload.title,
      body: payload.body,
      payload: payload.payload,
      scheduled_for: payload.scheduled_for,
      next_attempt_at: payload.scheduled_for,
      expires_at: payload.expires_at ?? null,
      max_attempts: payload.max_attempts,
      idempotency_key: payload.idempotency_key,
      status: 'pending',
    })

  if (error) {
    const isConflict = error.code === '23505'
    if (isConflict) {
      const { data: existing, error: lookupError } = await (supabase as any)
        .from('notification_queue')
        .select('user_id,entity_type,entity_id,channel,title,body,payload,scheduled_for,expires_at,max_attempts')
        .eq('idempotency_key', payload.idempotency_key)
        .maybeSingle()
      if (!lookupError && existing) {
        const sameLogicalJob = existing.user_id === payload.user_id
          && existing.entity_type === payload.entity_type
          && existing.entity_id === payload.entity_id
          && existing.channel === payload.channel
          && existing.title === payload.title
          && existing.body === payload.body
          && existing.scheduled_for === payload.scheduled_for
          && (existing.expires_at ?? null) === (payload.expires_at ?? null)
          && existing.max_attempts === payload.max_attempts
          && JSON.stringify(existing.payload ?? {}) === JSON.stringify(payload.payload ?? {})
        if (sameLogicalJob) {
          return NextResponse.json({ success: true, code: 'ALREADY_ENQUEUED', idempotent: true })
        }
      }
    }
    return NextResponse.json(
      { error: error.message, code: isConflict ? 'IDEMPOTENCY_KEY_REUSED' : 'QUEUE_INSERT_FAILED' },
      { status: isConflict ? 409 : 500 },
    )
  }

  return NextResponse.json({ success: true, code: 'ENQUEUED' })
}
