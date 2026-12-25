import { withSignedDevice } from '../signed'
import { createAdminClient } from '@/lib/supabase/admin'
import { contractNotice, contractNoticeRows } from '@/lib/devices/contractNotifications'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  return withSignedDevice(request, async ({ device, body, now }) => {
    const parsed = contractNotice.safeParse(body)
    if (!parsed.success) return Response.json({ code: 'INVALID_REQUEST' }, { status: 400 })
    const db = createAdminClient() as any
    const { data, error } = await db.rpc('contract_read', { p_user: device.user_id, p_id: parsed.data.id })
    if (error && error.message !== 'NOT_FOUND') throw error
    const rows = data ? contractNoticeRows(data, device, parsed.data, now) : []
    if (!rows.length) return Response.json({ code: 'STALE_NOTICE' }, { status: 409 })
    const queued = await db.from('notification_queue').upsert(rows, {
      onConflict: 'idempotency_key', ignoreDuplicates: true,
    })
    if (queued.error) throw queued.error
    return Response.json({ ok: true })
  })
}
