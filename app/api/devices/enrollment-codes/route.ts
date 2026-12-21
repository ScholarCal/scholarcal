import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createDeviceRegistry } from '@/lib/devices/supabaseDeviceStores'
import { createAdminClient } from '@/lib/supabase/admin'
import { fromDesktopShell, noStore } from '../shared'

export const dynamic = 'force-dynamic'

/**
 * DEV-023: the signed-in desktop app asks for a single-use code and hands it
 * to the companion on the same machine, which adds the machine once the owner
 * taps Add. Every plan, Free included (DEV-014).
 */
export async function POST(request: Request) {
  if (!fromDesktopShell(request)) return new Response(null, { status: 403 })
  const auth = await authenticateRequest(request)
  if (!auth || auth.authMode !== 'cookie') return new Response(null, { status: 401 })
  const registry = createDeviceRegistry(createAdminClient() as any)
  try {
    const { code, expires_at } = await registry.mintEnrollmentCode(auth.user.id, new Date())
    return NextResponse.json({ code, expires_at, userId: auth.user.id }, { headers: noStore })
  } catch {
    return new Response(null, { status: 503 })
  }
}
