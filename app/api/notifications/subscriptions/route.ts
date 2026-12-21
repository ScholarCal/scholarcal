import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createNotificationSubscriptionSchema, deleteNotificationSubscriptionSchema } from '@/lib/notifications/schema'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any)
    .from('notification_subscriptions')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message, code: 'SUBSCRIPTIONS_FETCH_FAILED' }, { status: 500 })
  }

  return NextResponse.json({ success: true, data: data ?? [] })
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = createNotificationSubscriptionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = parsed.data
  const endpoint = payload.channel === 'mobile_push' ? payload.token : payload.endpoint
  const { data, error } = await (supabase as any)
    .from('notification_subscriptions')
    .upsert({
      user_id: user.id,
      channel: payload.channel,
      provider: payload.provider ?? null,
      endpoint,
      p256dh: payload.channel === 'web_push' ? payload.keys.p256dh : null,
      auth: payload.channel === 'web_push' ? payload.keys.auth : null,
      device_label: payload.device_label ?? null,
      enabled: payload.enabled,
    }, { onConflict: 'user_id,endpoint' })
    .select('*')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message, code: 'SUBSCRIPTION_UPSERT_FAILED' }, { status: 500 })
  }

  return NextResponse.json({ success: true, data })
}

export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = deleteNotificationSubscriptionSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  // NTF-022: the phone signs out with its own token, which it knows; the row
  // id it does not. Releasing a token that is not registered is a success.
  if ('token' in parsed.data) {
    const { error } = await (auth.supabase as any)
      .from('notification_subscriptions')
      .delete()
      .eq('user_id', auth.user.id)
      .eq('channel', 'mobile_push')
      .eq('endpoint', parsed.data.token)
    if (error) {
      return NextResponse.json({ error: error.message, code: 'SUBSCRIPTION_DELETE_FAILED' }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  }

  const { data, error } = await (auth.supabase as any)
    .from('notification_subscriptions')
    .delete()
    .eq('user_id', auth.user.id)
    .eq('id', parsed.data.id)
    .select('id')
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message, code: 'SUBSCRIPTION_DELETE_FAILED' }, { status: 500 })
  }
  if (!data) {
    return NextResponse.json({ error: 'Subscription not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  return NextResponse.json({ success: true })
}
