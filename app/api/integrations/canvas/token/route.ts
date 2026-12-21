import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import { NextResponse } from 'next/server'
import { runCanvasSync } from '@/lib/integrations/syncWorker'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

const tokenSchema = z.object({
  canvas_domain: z.string().min(1, 'canvas_domain is required').transform((v) =>
    v.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  ),
  canvas_access_token: z.string().min(20, 'canvas_access_token must be at least 20 characters').transform((v) => v.trim()),
})

export async function POST(req: Request) {
  try {
    const auth = await authenticateRequest(req)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase, user } = auth

    const rawBody = await req.json().catch(() => ({}))
    const parsed = tokenSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const { canvas_domain, canvas_access_token } = parsed.data

    const sync = async () => {
      const result = await runCanvasSync(supabase, user.id)
      if (result.status === 'failed') {
        return NextResponse.json({ error: result.error?.includes('token expired')
          ? 'Canvas rejected this token. Generate a new one and reconnect.'
          : 'Token saved, but course sync failed. Check Settings → Integrations.' }, { status: 502 })
      }
      return NextResponse.json({ success: true, syncStatus: result.status })
    }

    const payload = {
      user_id: user.id,
      user_email: user.email ?? '',
      provider: 'canvas' as const,
      status: 'active' as const,
      last_sync_at: null,
      last_sync_error: null,
      access_token: null,
      refresh_token: null,
      token_expires_at: null,
      canvas_domain,
      canvas_access_token,
      canvas_token_added_at: new Date().toISOString(),
    }

    // Primary path (new schema with unique user_id/provider)
    let writeError: Error | null = null
    const upsertResult = await calendarIntegrations(supabase)
      .upsert(payload, { onConflict: 'user_id,provider' })

    if (!upsertResult.error) {
      return await sync()
    }

    // Fallback for legacy schema without unique(user_id,provider)
    const existing = await calendarIntegrations(supabase)
      .select('id')
      .eq('user_id', user.id)
      .eq('provider', 'canvas')
      .maybeSingle()

    if (existing.data?.id) {
      const updateResult = await calendarIntegrations(supabase)
        .update(payload)
        .eq('id', existing.data.id)
      if (updateResult.error) writeError = new Error(updateResult.error.message)
    } else {
      const insertResult = await calendarIntegrations(supabase)
        .insert(payload)
      if (insertResult.error) writeError = new Error(insertResult.error.message)
    }

    if (writeError) {
      console.error('Failed to store Canvas token:', writeError.message)
      return NextResponse.json({ error: `Failed to store token: ${writeError.message}` }, { status: 500 })
    }

    return await sync()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to store Canvas token'
    return NextResponse.json({ error: msg }, { status: 400 })
  }
}
