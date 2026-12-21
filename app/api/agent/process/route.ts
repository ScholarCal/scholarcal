import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { AgentIdentityService } from '@/lib/agent/identity'
import { AgentMessenger } from '@/lib/agent/messenger'
import { processPendingForAgent } from '@/lib/agent/processPending'

export const dynamic = 'force-dynamic'

/**
 * POST /api/agent/process — process pending agent messages (cron; also runs
 * hands-free on the recipient's /api/requests poll via the shared helper).
 */
export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const profile = await new AgentIdentityService(supabase).getOrCreateProfile(user.id)

  const expired = await new AgentMessenger(supabase).expireOld()
  const results = await processPendingForAgent(supabase, profile.id, { limit: 50 })

  return NextResponse.json({
    expired,
    processed: results.length,
    results,
  })
}
