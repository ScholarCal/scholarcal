import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { getOrProvisionPlatformAgent } from '@/lib/claw/platformAgent'

export const dynamic = 'force-dynamic'

/** GET /api/claw/ui/agent — the session user's platform agent (provisioned on demand). */
export async function GET() {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Agent pairing is not configured on this server yet.' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const agent = await getOrProvisionPlatformAgent({
      db: supabase,
      serviceDb: getClawServiceDb(),
      userId: user.id,
      displayName: (user.user_metadata?.full_name as string) || (user.email?.split('@')[0] ?? 'My Agent'),
      config,
    })
    return NextResponse.json({ agent })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to load agent' }, { status: 500 })
  }
}
