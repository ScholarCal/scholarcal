import { NextResponse } from 'next/server'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { deviceError, noStore } from './shared'

export const dynamic = 'force-dynamic'

/** Settings, Your machines: the owner's verified machines (session auth). */
export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) return NextResponse.json({ error: 'Sign in to see your machines.' }, { status: 401 })
  try {
    const devices = await createDeviceRegistry(createAdminClient() as any).list(user.id, new Date())
    return NextResponse.json({ devices }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not load your machines. Try again shortly.' }, { status: 503 })
  }
}

/**
 * DEV-001/023: the companion adds its machine. Signed with the new device
 * key; the enrollment code from the desktop app proves the owner.
 */
export async function POST(request: Request) {
  const raw = await request.text()
  let body: Record<string, unknown> = {}
  try { body = raw ? JSON.parse(raw) : {} } catch { return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 }) }
  try {
    const result = await createDeviceRegistry(createAdminClient() as any).enroll({
      code: body.code, publicKey: body.public_key, name: body.name, platform: body.platform, runtimes: body.runtimes,
    }, signedRequestParts(request, raw), new Date())
    if (!result.ok) return deviceError(result)
    const { device, created } = result.value
    return NextResponse.json({ device: { id: device.id, name: device.name, platform: device.platform } }, { status: created ? 201 : 200, headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not add this machine. Try again shortly.' }, { status: 503 })
  }
}
