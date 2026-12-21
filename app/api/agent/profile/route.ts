import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { AgentIdentityService } from '@/lib/agent/identity'

export const dynamic = 'force-dynamic'

/**
 * GET /api/agent/profile — get or create agent profile
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const profile = await new AgentIdentityService(supabase).getOrCreateProfile(user.id)
  return NextResponse.json(profile)
}

/**
 * PATCH /api/agent/profile — update agent profile
 * Body: { displayName?, autoAcceptThreshold?, preferences? }
 */
export async function PATCH(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() }

  if (body.displayName !== undefined) updates.display_name = body.displayName
  if (body.autoAcceptThreshold !== undefined) {
    const threshold = Number(body.autoAcceptThreshold)
    if (threshold < 0 || threshold > 1) {
      return NextResponse.json({ error: 'Threshold must be between 0 and 1' }, { status: 400 })
    }
    updates.auto_accept_threshold = threshold
  }
  if (body.preferences !== undefined) updates.preferences = body.preferences

  const { error } = await supabase
    .from('agent_profiles')
    .update(updates)
    .eq('user_id', user.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
