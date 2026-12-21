import { NextResponse } from 'next/server'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceError, noStore } from '../shared'

export const dynamic = 'force-dynamic'

/**
 * DEV-025: the machine's one ScholarCal key for every chat on it. Only the
 * companion asks (signed with the device key); it keeps the key in the OS
 * keychain and adds it inside its local MCP bridge, so no chat ever sees it.
 */
export async function POST(request: Request) {
  const raw = await request.text()
  try {
    const registry = createDeviceRegistry(createAdminClient() as any)
    const auth = await registry.authenticate(signedRequestParts(request, raw), new Date())
    if (!auth.ok) return deviceError(auth)
    const { key } = await registry.issueMcpKey(auth.value)
    return NextResponse.json({ key }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not set up the agent connection. The companion retries.' }, { status: 503 })
  }
}
