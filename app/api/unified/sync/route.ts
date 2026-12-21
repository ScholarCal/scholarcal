/**
 * POST /api/unified/sync
 * Body: { provider: "canvas" | "google" | "microsoft" | "caldav" | "all" }
 *
 * Unified sync dispatcher. Routes to the correct provider sync worker
 * based on the provider field. When provider="all", runs both concurrently
 * and merges the results.
 *
 * Response: SyncResult | { canvas: SyncResult, google: SyncResult, microsoft: SyncResult }
 * Status: 200 all success, 207 partial, 400 bad request, 401 unauth, 500 failed
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { runCanvasSync } from '@/lib/integrations/syncWorker'
import { runGoogleSync } from '@/lib/integrations/googleSyncWorker'
import { runMicrosoftSync } from '@/lib/integrations/microsoftSyncWorker'
import { runCalDavSync } from '@/lib/integrations/caldavSyncWorker'
import { syncAllSubscriptions } from '@/lib/integrations/icalSubscriptions'
import type { SyncResult } from '@/lib/integrations/types'

export const dynamic = 'force-dynamic'
// Allow up to 30s for sync — Canvas with many courses can take ~5-10s
export const maxDuration = 30

function resultStatus(result: SyncResult): number {
  if (result.status === 'success') return 200
  if (result.status === 'partial') return 207
  return 500
}

async function ensureCanvasConnectionFromEnv(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  userEmail: string | null | undefined
): Promise<{ ok: boolean; reason?: string }> {
  const activeQuery = await supabase
    .from('calendar_integrations')
    .select('id')
    .eq('user_id', userId)
    .eq('provider', 'canvas')
    .eq('status', 'active')
    .maybeSingle()

  // Legacy schema fallback (no status column)
  const activeRow = activeQuery.error && /status/i.test(activeQuery.error.message)
    ? await supabase
      .from('calendar_integrations')
      .select('id')
      .eq('user_id', userId)
      .eq('provider', 'canvas')
      .maybeSingle()
    : activeQuery

  if (activeRow.data?.id) return { ok: true }

  const rawDomain = process.env.CANVAS_DOMAIN?.trim() ?? ''
  const rawToken = process.env.CANVAS_API_KEY?.trim() ?? ''

  if (!rawDomain || !rawToken) {
    return { ok: false, reason: 'Missing CANVAS_DOMAIN or CANVAS_API_KEY in server env' }
  }

  const canvas_domain = rawDomain.replace(/^https?:\/\//i, '').replace(/\/$/, '')

  const payloadWithStatus = {
    user_id: userId,
    user_email: userEmail ?? '',
    provider: 'canvas',
    status: 'active',
    canvas_domain,
    canvas_access_token: rawToken,
    canvas_token_added_at: new Date().toISOString(),
  }

  const payloadLegacy = {
    user_id: userId,
    user_email: userEmail ?? '',
    provider: 'canvas',
    canvas_domain,
    canvas_access_token: rawToken,
    canvas_token_added_at: new Date().toISOString(),
  }

  const upsertPrimary = await supabase
    .from('calendar_integrations')
    .upsert(payloadWithStatus, { onConflict: 'user_id,provider' })

  if (!upsertPrimary.error) return { ok: true }

  const statusMissing = /status/i.test(upsertPrimary.error.message)
  const chosenPayload = statusMissing ? payloadLegacy : payloadWithStatus

  const upsertFallback = await supabase
    .from('calendar_integrations')
    .upsert(chosenPayload, { onConflict: 'user_id,provider' })

  if (!upsertFallback.error) return { ok: true }

  // Final fallback for environments missing unique index/constraint on (user_id, provider)
  const existingRow = await supabase
    .from('calendar_integrations')
    .select('id')
    .eq('user_id', userId)
    .eq('provider', 'canvas')
    .maybeSingle()

  if (existingRow.data?.id) {
    const updateResult = await supabase
      .from('calendar_integrations')
      .update(chosenPayload)
      .eq('id', existingRow.data.id)

    if (updateResult.error) {
      return { ok: false, reason: `Canvas env bootstrap update failed: ${updateResult.error.message}` }
    }
  } else {
    const insertResult = await supabase
      .from('calendar_integrations')
      .insert(chosenPayload)

    if (insertResult.error) {
      return { ok: false, reason: `Canvas env bootstrap insert failed: ${insertResult.error.message}` }
    }
  }

  const verify = await supabase
    .from('calendar_integrations')
    .select('id')
    .eq('user_id', userId)
    .eq('provider', 'canvas')
    .maybeSingle()

  if (!verify.data?.id) {
    return { ok: false, reason: 'Canvas env bootstrap completed but no row found for user/provider' }
  }

  return { ok: true }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    // ── Auth ────────────────────────────────────────────────────────────────
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = user.id

    // ── Parse body ──────────────────────────────────────────────────────────
    let provider: string
    try {
      const body = await request.json()
      provider = (body?.provider ?? 'all').toString().toLowerCase()
    } catch {
      provider = 'all'
    }

    if (!['canvas', 'google', 'microsoft', 'caldav', 'all'].includes(provider)) {
      return NextResponse.json(
        { error: "provider must be one of: 'canvas', 'google', 'microsoft', 'caldav', 'all'" },
        { status: 400 }
      )
    }

    // ── Dispatch ────────────────────────────────────────────────────────────

    if (provider === 'canvas' || provider === 'all') {
      const bootstrap = await ensureCanvasConnectionFromEnv(supabase, userId, user.email)
      if (!bootstrap.ok && provider === 'canvas') {
        return NextResponse.json(
          {
            connectionId: '',
            status: 'failed',
            eventsInserted: 0,
            eventsUpdated: 0,
            eventsUnchanged: 0,
            eventsStaled: 0,
            proposedCreated: 0,
            error: `No active Canvas connection found. ${bootstrap.reason ?? ''}`.trim(),
            windowStart: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
            windowEnd: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString(),
            durationMs: 0,
          },
          { status: 500 }
        )
      }
    }

    if (provider === 'canvas') {
      const result = await runCanvasSync(supabase, userId)
      return NextResponse.json(result, { status: resultStatus(result) })
    }

    if (provider === 'google') {
      const result = await runGoogleSync(supabase, userId)
      return NextResponse.json(result, { status: resultStatus(result) })
    }

    if (provider === 'microsoft') {
      const result = await runMicrosoftSync(supabase, userId)
      return NextResponse.json(result, { status: resultStatus(result) })
    }

    if (provider === 'caldav') {
      const result = await runCalDavSync(supabase, userId)
      return NextResponse.json(result, { status: resultStatus(result) })
    }

    // provider === 'all' — run all concurrently
    const [canvasResult, googleResult, microsoftResult, caldavResult, icalResult] = await Promise.all([
      runCanvasSync(supabase, userId).catch<SyncResult>(err => ({
        connectionId: '',
        status: 'failed',
        eventsInserted: 0, eventsUpdated: 0, eventsUnchanged: 0,
        eventsStaled: 0, proposedCreated: 0,
        error: err instanceof Error ? err.message : 'Canvas sync threw',
        windowStart: new Date().toISOString(),
        windowEnd: new Date().toISOString(),
        durationMs: 0,
      })),
      runGoogleSync(supabase, userId).catch<SyncResult>(err => ({
        connectionId: '',
        status: 'failed',
        eventsInserted: 0, eventsUpdated: 0, eventsUnchanged: 0,
        eventsStaled: 0, proposedCreated: 0,
        error: err instanceof Error ? err.message : 'Google sync threw',
        windowStart: new Date().toISOString(),
        windowEnd: new Date().toISOString(),
        durationMs: 0,
      })),
      runMicrosoftSync(supabase, userId).catch<SyncResult>(err => ({
        connectionId: '',
        status: 'failed',
        eventsInserted: 0, eventsUpdated: 0, eventsUnchanged: 0,
        eventsStaled: 0, proposedCreated: 0,
        error: err instanceof Error ? err.message : 'Microsoft sync threw',
        windowStart: new Date().toISOString(),
        windowEnd: new Date().toISOString(),
        durationMs: 0,
      })),
      runCalDavSync(supabase, userId).catch<SyncResult>(err => ({
        connectionId: '',
        status: 'failed',
        eventsInserted: 0, eventsUpdated: 0, eventsUnchanged: 0,
        eventsStaled: 0, proposedCreated: 0,
        error: err instanceof Error ? err.message : 'CalDAV sync threw',
        windowStart: new Date().toISOString(),
        windowEnd: new Date().toISOString(),
        durationMs: 0,
      })),
      syncAllSubscriptions(supabase, userId).catch((err) => ({
        synced: 0,
        imported: 0,
        updated: 0,
        stale: 0,
        errors: [err instanceof Error ? err.message : 'iCal sync threw'],
      })),
    ])

    const statuses = [canvasResult.status, googleResult.status, microsoftResult.status, caldavResult.status]
    const allSuccess = statuses.every((status) => status === 'success')
    const allFailed = statuses.every((status) => status === 'failed')

    const overallStatus = allSuccess ? 200 : allFailed ? 500 : 207

    return NextResponse.json(
      { canvas: canvasResult, google: googleResult, microsoft: microsoftResult, caldav: caldavResult, ical: icalResult },
      { status: overallStatus }
    )
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'Unhandled unified sync route error'
    return NextResponse.json({ error: 'Unified sync route failed', detail }, { status: 500 })
  }
}
