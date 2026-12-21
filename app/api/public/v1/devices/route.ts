import { NextResponse } from 'next/server'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { cleanConversationLabel } from '@/lib/devices/presence'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * DEV-024 (MCP list_devices): which of the owner's machines exist, which are
 * online right now, and what each can run. this_device marks the machine
 * whose connection made the call.
 */
export async function GET(request: Request) {
  const db = createAdminClient()
  const auth = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!auth) return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }
  try {
    const devices = await createDeviceRegistry(db as any).list(auth.userId, new Date(), auth.keyId)
    const label = cleanConversationLabel(request.headers.get('x-scholarcal-conversation'))
    return NextResponse.json({
      devices,
      online: devices.filter((device) => device.online).length,
      ...(label ? { conversation_label: label } : {}),
      ...(devices.length === 0 ? { hint: 'No machines yet. Open the ScholarCal app on each computer and choose Add this computer when the robot asks.' } : {}),
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'Could not load your machines. Try again shortly.', code: 'DEVICES_UNAVAILABLE' }, { status: 503 })
  }
}
