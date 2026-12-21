import { NextResponse } from 'next/server'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceError, noStore } from '../shared'

export const dynamic = 'force-dynamic'

/** DEV-023: the companion checks in about once a minute; presence is per device. */
export async function POST(request: Request) {
  const raw = await request.text()
  let body: Record<string, unknown> = {}
  try { body = raw ? JSON.parse(raw) : {} } catch { return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 }) }
  try {
    const registry = createDeviceRegistry(createAdminClient() as any)
    const now = new Date()
    const auth = await registry.authenticate(signedRequestParts(request, raw), now)
    if (!auth.ok) return deviceError(auth)
    const device = await registry.heartbeat(auth.value, body.runtimes, now, body.runtime_models)
    return NextResponse.json({ device: { id: device.id, name: device.name, last_seen_at: device.last_seen_at } }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not reach your machine list. The next check-in retries.' }, { status: 503 })
  }
}
