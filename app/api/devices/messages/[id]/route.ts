import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createDeviceMessenger } from '@/lib/devices/supabaseDeviceStores'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * DEV-041: the job result a "finished / failed / timed out" push opens on the
 * phone. The owner's own signed-in session only (authenticateRequest refuses
 * API keys), and only the owner's own messages.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await params
  try {
    const result = await createDeviceMessenger(createAdminClient() as any).get(auth.user.id, id, new Date())
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
    return NextResponse.json({ message: result.value }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not reach your machines. Try again shortly.', code: 'DEVICES_UNAVAILABLE' }, { status: 503, headers: noStore })
  }
}
