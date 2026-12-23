/**
 * GET  /api/settings
 *   Returns the authenticated user's settings.
 *   On first call (no row yet) upserts defaults and returns them.
 *
 * PATCH /api/settings
 *   Body: Partial<UserSettings> (any subset of fields)
 *   Updates the user's settings row and returns the full updated settings.
 */

import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { patchSettingsSchema, SETTINGS_DEFAULTS } from '@/lib/settings/schema'
import {
  ReminderSettingsReconciler,
  type ReminderReconciliationResult,
} from '@/lib/notifications/reminderSettingsReconciler'
import type { ReminderSettingsRow } from '@/lib/notifications/reminderQueue'

export const dynamic = 'force-dynamic'

// ── helpers ───────────────────────────────────────────────────────────────────

/** Strip DB-internal columns before returning to the client */
function toApiShape(row: Record<string, unknown>) {
  const {
    id: _id,
    user_id: _uid,
    created_at: _ca,
    updated_at: _ua,
    // Verification internals are server-only. Even though the code is HMACed,
    // a settings GET has no reason to expose the hash, expiry, or attempt count.
    phone_verification_code_hash: _phoneCodeHash,
    phone_verification_expires_at: _phoneCodeExpiry,
    phone_verification_attempts: _phoneCodeAttempts,
    ...rest
  } = row
  return rest
}

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await supabase
    .from('user_settings')
    .select('*')
    .eq('user_id', user.id as never)
    .single()

  if (error) {
    // PGRST116 = "No rows returned" — first access, create defaults
    if (error.code === 'PGRST116') {
      const { data: inserted, error: insertError } = await supabase
        .from('user_settings')
        .insert({ user_id: user.id, ...SETTINGS_DEFAULTS } as never)
        .select('*')
        .single()

      if (insertError || !inserted) {
        return NextResponse.json(
          { error: insertError?.message ?? 'Failed to initialise settings' },
          { status: 500 },
        )
      }
      return NextResponse.json({ settings: toApiShape(inserted as Record<string, unknown>) })
    }

    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ settings: toApiShape(data as Record<string, unknown>) })
}

// ── PATCH ─────────────────────────────────────────────────────────────────────

export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const result = patchSettingsSchema.safeParse(body)
  if (!result.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: result.error.flatten().fieldErrors },
      { status: 400 },
    )
  }

  if (Object.keys(result.data).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  // The server's clock records when the AI choice was made (SEC-018).
  const patch = result.data.ai_data_consent
    ? { ...result.data, ai_data_consent_at: new Date().toISOString() }
    : result.data

  // Try UPDATE first — this preserves existing column values
  const { data: updated, error: updateError } = await supabase
    .from('user_settings')
    .update(patch as never)
    .eq('user_id', user.id as never)
    .select('*')
    .single()

  let data = updated
  let error = updateError

  // PGRST116 = no row matched — first-time user who skipped GET, insert with defaults
  if (updateError?.code === 'PGRST116') {
    const { data: inserted, error: insertError } = await supabase
      .from('user_settings')
      .insert({ user_id: user.id, ...SETTINGS_DEFAULTS, ...patch } as never)
      .select('*')
      .single()
    data = inserted
    error = insertError
  }

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Update failed' }, { status: 500 })
  }

  const reminderPreferenceKeys = new Set([
    'notify_in_app',
    'notify_email',
    'notify_push',
    'notify_sms',
    'synced_event_reminders',
  ])
  const shouldReconcile = Object.keys(result.data).some((key) => reminderPreferenceKeys.has(key))
  let reminderReconciliation: ReminderReconciliationResult | null = null
  if (shouldReconcile) {
    try {
      reminderReconciliation = await new ReminderSettingsReconciler(
        supabase,
        user.id,
        data as unknown as ReminderSettingsRow,
      ).reconcileUpcoming()
    } catch (reconcileError) {
      console.error('[settings.reminders.reconcile.failed]', {
        userId: user.id,
        error: reconcileError instanceof Error ? reconcileError.message : String(reconcileError),
      })
    }
  }

  return NextResponse.json({
    settings: toApiShape(data as Record<string, unknown>),
    reminder_reconciliation: reminderReconciliation,
  })
}
