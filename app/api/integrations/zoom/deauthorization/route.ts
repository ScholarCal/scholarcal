import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function POST(request: Request) {
  const rawBody = await request.text()
  const timestamp = request.headers.get('x-zm-request-timestamp') ?? ''
  const signature = request.headers.get('x-zm-signature') ?? ''
  const secret = process.env.ZOOM_WEBHOOK_SECRET_TOKEN
  if (!secret || !timestamp || !signature) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const epoch = Number(timestamp)
  if (!Number.isFinite(epoch) || Math.abs(Date.now() / 1000 - epoch) > 300) {
    return NextResponse.json({ error: 'Stale request' }, { status: 401 })
  }
  const expected = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${rawBody}`).digest('hex')}`
  if (!safeEqual(signature, expected)) return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })

  const body = JSON.parse(rawBody) as { event?: string; payload?: { user_id?: string; client_id?: string } }
  const payload = body.payload
  if (body.event !== 'app_deauthorized' || payload?.client_id !== process.env.ZOOM_CLIENT_ID || !payload?.user_id) {
    return NextResponse.json({ error: 'Invalid event' }, { status: 400 })
  }
  const db = createAdminClient() as any
  const { error } = await db.from('calendar_integrations').delete()
    .eq('provider', 'zoom').contains('provider_metadata', { zoomUserId: payload.user_id })
  if (error) return NextResponse.json({ error: 'Deletion failed' }, { status: 500 })
  return NextResponse.json({ success: true })
}
