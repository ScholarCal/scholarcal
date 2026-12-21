import { NextResponse } from 'next/server'
import { createDeviceMessenger, createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'
import type { DeviceMessenger } from '@/lib/devices/messages'
import type { DeviceRegistry } from '@/lib/devices/registry'
import type { DeviceRecord } from '@/lib/devices/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { createApprovalDesk } from '@/lib/approvals/supabaseApprovalStores'
import type { ApprovalDesk } from '@/lib/approvals/approvals'
import { deviceError } from '../shared'

type Handler = (ctx: { device: DeviceRecord; body: Record<string, unknown>; registry: DeviceRegistry; messenger: DeviceMessenger; approvals: ApprovalDesk; now: Date }) => Promise<Response>

/** A request signed by one of the owner's verified machines (DEV-001). */
export async function withSignedDevice(request: Request, handler: Handler): Promise<Response> {
  const raw = await request.text()
  let body: Record<string, unknown> = {}
  try { body = raw ? JSON.parse(raw) : {} } catch { return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 }) }
  try {
    const db = createAdminClient() as any
    const registry = createDeviceRegistry(db)
    const now = new Date()
    const auth = await registry.authenticate(signedRequestParts(request, raw), now)
    if (!auth.ok) return deviceError(auth)
    return await handler({ device: auth.value, body, registry, messenger: createDeviceMessenger(db), approvals: createApprovalDesk(db, { notify: false }), now })
  } catch {
    return NextResponse.json({ error: 'ScholarCal could not handle this right now. Try again shortly.', code: 'DEVICES_UNAVAILABLE' }, { status: 503 })
  }
}
