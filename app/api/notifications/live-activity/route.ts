import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { saveUserSettingColumns } from '@/lib/settings/saveSettingColumns'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }

const tokenSchema = z.object({
  installation_id: z.string().uuid().optional(),
  kind: z.enum(['push_to_start', 'activity']),
  // ActivityKit tokens arrive as raw bytes; the app sends them hex encoded.
  token: z.string().trim().toLowerCase().regex(/^[0-9a-f]{16,512}$/),
  event_id: z.string().trim().min(1).max(200).optional(),
}).refine((value) => value.kind === 'push_to_start' || Boolean(value.event_id), { message: 'event_id is required for an activity token' })

const settingSchema = z.object({ enabled: z.boolean() })

function pending(error: { code?: string; message?: string } | null) {
  return Boolean(error && (error.code === '42P01' || error.code === '42703' || error.code === 'PGRST204' || error.code === 'PGRST205'
    || /live_activity/.test(error.message ?? '')))
}

/** GET /api/notifications/live-activity (NTF-017): the "Countdown banner for upcoming events" setting (default on). */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401, headers })
  const { data, error } = await (auth.supabase as any).from('user_settings')
    .select('live_activity_countdown').eq('user_id', auth.user.id).maybeSingle()
  // Before the migration (or without a settings row) the banner reads as on.
  const enabled = error ? true : data?.live_activity_countdown !== false
  return NextResponse.json({ enabled }, { headers })
}

/** PUT { enabled } saves the setting on the user's settings row (created with defaults when missing). */
export async function PUT(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401, headers })
  const parsed = settingSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED' }, { status: 400, headers })
  const { error } = await saveUserSettingColumns(auth.supabase, auth.user.id, { live_activity_countdown: parsed.data.enabled })
  if (error) {
    const code = pending(error) ? 'MIGRATION_PENDING' : 'SETTING_SAVE_FAILED'
    return NextResponse.json({ error: 'Could not save.', code }, { status: 503, headers })
  }
  return NextResponse.json({ enabled: parsed.data.enabled }, { headers })
}

/**
 * POST { kind, token, event_id? } registers this device's ActivityKit
 * push-to-start token, or a running activity's update token (with its event),
 * so reminders-dispatch can start and end the countdown banner.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  // NTF-021: every refusal is logged (never the token), so a phone that fails
  // to register is distinguishable from one that never asked.
  if (!auth) {
    console.warn('[live-activity] token registration refused', { code: 'UNAUTHORIZED' })
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401, headers })
  }
  const parsed = tokenSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    console.warn('[live-activity] token registration refused', { code: 'VALIDATION_FAILED' })
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED' }, { status: 400, headers })
  }
  const { kind, token, event_id } = parsed.data
  const { error } = await (auth.supabase as any).from('live_activity_tokens').upsert({
    user_id: auth.user.id,
    ...(parsed.data.installation_id ? { installation_id: parsed.data.installation_id } : {}),
    kind,
    token,
    event_id: kind === 'activity' ? event_id : null,
    enabled: true,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,token' })
  if (error) {
    const code = pending(error) ? 'MIGRATION_PENDING' : 'TOKEN_SAVE_FAILED'
    console.warn('[live-activity] token registration refused', { code, kind, db: error.code, message: error.message })
    return NextResponse.json({ error: 'Could not register the countdown banner.', code }, { status: 503, headers })
  }
  // One phone, one account: when another account signs in on this phone its
  // token stops carrying the previous account's banners (private titles).
  // If that fails, registration fails too (the app retries) rather than leave
  // the previous account's countdowns flowing to this phone.
  let released = false
  try {
    const { error: releaseError } = await (createAdminClient() as any).from('live_activity_tokens').delete().eq('token', token).neq('user_id', auth.user.id)
    released = !releaseError
    if (releaseError) console.warn('[live-activity] could not release the token from other accounts', releaseError.message)
  } catch (cleanupError) {
    console.warn('[live-activity] could not release the token from other accounts', cleanupError instanceof Error ? cleanupError.message : cleanupError)
  }
  if (!released) {
    // Nothing is delivered on a half-done registration: drop this account's row too.
    await (auth.supabase as any).from('live_activity_tokens').delete().eq('user_id', auth.user.id).in('token', [token])
    return NextResponse.json({ error: 'Could not register the countdown banner.', code: 'TOKEN_TRANSFER_FAILED' }, { status: 503, headers })
  }
  // NTF-021: the only server-side sign that a phone registered (never the token itself).
  console.info('[live-activity] token registered', { kind })
  return NextResponse.json({ success: true }, { headers })
}

const releaseSchema = z.object({ tokens: z.array(z.string().trim().toLowerCase().regex(/^[0-9a-f]{16,512}$/)).min(1).max(20) })

/** DELETE { tokens } on sign-out: this phone stops receiving the account's countdown banners. */
export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401, headers })
  const parsed = releaseSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED' }, { status: 400, headers })
  const { error } = await (auth.supabase as any).from('live_activity_tokens').delete()
    .eq('user_id', auth.user.id).in('token', parsed.data.tokens)
  if (error && !pending(error)) return NextResponse.json({ error: 'Could not release.', code: 'TOKEN_RELEASE_FAILED' }, { status: 503, headers })
  return NextResponse.json({ success: true }, { headers })
}
