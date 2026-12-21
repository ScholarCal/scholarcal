import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAuth } from '@/lib/auth/resolveAuth'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

/**
 * GET — Get a public agent profile.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const { data, error } = await (supabase as any)
    .from('agent_profiles')
    .select('id, user_id, display_name, agent_type, capabilities, public_profile, created_at')
    .eq('id', id)
    .maybeSingle()

  if (error || !data) {
    return NextResponse.json({ error: 'Agent not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  // Non-public profiles require OWNERSHIP, not merely a logged-in caller.
  // Checking only that resolveAuth returned something let any authenticated
  // user read anyone's private agent profile.
  if (!data.public_profile) {
    const auth = await resolveAuth(_request, supabase)
    if (!auth || auth.user.id !== data.user_id) {
      return NextResponse.json({ error: 'Agent not found', code: 'NOT_FOUND' }, { status: 404 })
    }
  }

  const { user_id: _ownerId, ...agent } = data      // never expose the owner's id
  return NextResponse.json({ agent })
}

const patchSchema = z.object({
  display_name: z.string().min(1).max(200).optional(),
  webhook_url: z.string().url().nullable().optional(),
  capabilities: z.array(z.string().max(50)).max(20).optional(),
  public_profile: z.boolean().optional(),
  preferences: z.record(z.unknown()).optional(),
  auto_accept_threshold: z.number().min(0).max(1).optional(),
})

/**
 * PATCH — Update own agent profile.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const auth = await resolveAuth(request, supabase)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const updates: Record<string, unknown> = { ...parsed.data, updated_at: new Date().toISOString() }

  // agent_profiles restricts writes with `auth.uid() = user_id`, and API-key
  // traffic carries no session, so the anon client silently updates 0 rows.
  // Write through the service role and keep ownership explicit in the filter
  // below -- the same rule the public/v1 routes follow.
  const db = createAdminClient()
  const { data, error } = await (db as any)
    .from('agent_profiles')
    .update(updates)
    .eq('id', id)
    .eq('user_id', auth.user.id)
    .select('id, display_name, agent_type, webhook_url, capabilities, public_profile, updated_at')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: 'Agent not found or not owned', code: 'NOT_FOUND' }, { status: 404 })
  }

  return NextResponse.json({ agent: data })
}
