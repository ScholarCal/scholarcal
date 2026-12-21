import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveAuth } from '@/lib/auth/resolveAuth'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const registerSchema = z.object({
  display_name: z.string().min(1).max(200),
  agent_type: z.enum(['human_assistant', 'external_agent']).default('external_agent'),
  webhook_url: z.string().url().optional(),
  capabilities: z.array(z.string().max(50)).max(20).default([]),
  public_profile: z.boolean().default(false),
  preferences: z.record(z.unknown()).default({}),
  auto_accept_threshold: z.number().min(0).max(1).default(0.8),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const auth = await resolveAuth(request, supabase)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = registerSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = parsed.data

  // Upsert agent profile. Same reason as the PATCH route: agent_profiles
  // restricts writes with `auth.uid() = user_id`, which no API-key request can
  // satisfy. user_id below comes from the resolved auth, so the row written is
  // always the caller's own.
  const db = createAdminClient()
  const { data, error } = await (db as any)
    .from('agent_profiles')
    .upsert({
      user_id: auth.user.id,
      display_name: payload.display_name,
      agent_type: payload.agent_type,
      webhook_url: payload.webhook_url ?? null,
      capabilities: payload.capabilities,
      public_profile: payload.public_profile,
      preferences: payload.preferences,
      auto_accept_threshold: payload.auto_accept_threshold,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    .select('id, user_id, display_name, agent_type, webhook_url, capabilities, public_profile, created_at, updated_at')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message, code: 'UPSERT_FAILED' }, { status: 500 })
  }

  return NextResponse.json({ agent: data }, { status: 201 })
}
