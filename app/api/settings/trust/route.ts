import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { TRUST_DEFAULTS } from '@/lib/workflows/trustDefaults'

export const dynamic = 'force-dynamic'

// GET — list trust config for user, merged with defaults
export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { data: overrides } = await supabase
    .from('trust_config')
    .select('action, trust_level')
    .eq('user_id', user.id)

  // Merge: user overrides take precedence over defaults
  const overrideMap = new Map(
    (overrides ?? []).map((r: { action: string; trust_level: string }) => [r.action, r.trust_level])
  )

  const merged = Object.entries(TRUST_DEFAULTS).map(([action, defaultLevel]) => ({
    action,
    trust_level: overrideMap.get(action) ?? defaultLevel,
    is_default: !overrideMap.has(action),
  }))

  return NextResponse.json({ trust_levels: merged })
}

const patchSchema = z.object({
  action: z.string().min(1),
  trust_level: z.enum(['auto', 'confirm', 'deny']),
})

// PATCH — update trust level for an action
export async function PATCH(req: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const { action, trust_level } = parsed.data

  const { error } = await supabase
    .from('trust_config')
    .upsert(
      { user_id: user.id, action, trust_level, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,action' },
    )

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ action, trust_level })
}
