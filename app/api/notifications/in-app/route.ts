import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

const markInAppNotificationReadSchema = z.object({
  id: z.string().min(1),
  status: z.literal('read'),
})

export async function GET(request: Request = new Request('http://localhost')) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any)
    .from('notification_queue')
    .select('id,title,body,status,scheduled_for,sent_at,payload')
    .eq('user_id', user.id)
    .eq('channel', 'in_app')
    .eq('status', 'sent')
    .order('sent_at', { ascending: false })
    .limit(100)

  if (error) {
    return NextResponse.json({ error: error.message, code: 'IN_APP_NOTIFICATIONS_FETCH_FAILED' }, { status: 500 })
  }

  // Delivery is owned by the scheduler worker. A user's read request never
  // receives service-role authority or dispatches another user's jobs.
  return NextResponse.json({ success: true, notifications: data ?? [] })
}

export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = markInAppNotificationReadSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const { data, error } = await (supabase as any)
    .from('notification_queue')
    .update({ status: 'read' })
    .eq('id', parsed.data.id)
    .eq('user_id', user.id)
    .eq('channel', 'in_app')
    .select('id,status')

  if (error) {
    return NextResponse.json({ error: error.message, code: 'IN_APP_NOTIFICATION_UPDATE_FAILED' }, { status: 500 })
  }

  if (!data?.length) {
    return NextResponse.json({ error: 'Notification not found', code: 'IN_APP_NOTIFICATION_NOT_FOUND' }, { status: 404 })
  }

  return NextResponse.json({ success: true, data: data[0] })
}
