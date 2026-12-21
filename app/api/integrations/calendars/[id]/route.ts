import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  sync_enabled: z.boolean().optional(),
  is_write_default: z.boolean().optional(),
  use_for_availability: z.boolean().optional(),
}).refine((body) => Object.values(body).some((value) => value !== undefined), {
  message: 'At least one calendar setting is required',
})

/**
 * PATCH /api/integrations/calendars/:id — toggle a synced calendar on/off
 * (e.g. exclude a provider's holiday calendar). Disabling immediately hides
 * the calendar's events (is_stale = true — the unified feed filters them);
 * re-enabling restores them and the next sync reconciles.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { data: calendar } = await (supabase as any)
    .from('external_calendars')
    .select('id, user_id, connection_id, external_id, name, sync_enabled, is_read_only, is_write_default, use_for_availability, calendar_integrations!inner(provider,status)')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!calendar) {
    return NextResponse.json({ error: 'Calendar not found' }, { status: 404 })
  }

  const relatedIntegration = Array.isArray(calendar.calendar_integrations)
    ? calendar.calendar_integrations[0]
    : calendar.calendar_integrations
  const provider = typeof relatedIntegration?.provider === 'string'
    ? relatedIntegration.provider
    : null
  const integrationStatus = typeof relatedIntegration?.status === 'string'
    ? relatedIntegration.status
    : null
  const effectiveSyncEnabled = parsed.data.sync_enabled ?? (calendar.sync_enabled !== false)

  if ((parsed.data.is_write_default === true || parsed.data.use_for_availability === true)
    && (provider !== 'google' && provider !== 'microsoft' && provider !== 'caldav' || integrationStatus !== 'active')) {
    return NextResponse.json({ error: 'Only active Google, Microsoft, or CalDAV calendars can be used for scheduling' }, { status: 409 })
  }

  if (parsed.data.is_write_default === true && calendar.is_read_only === true) {
    return NextResponse.json({ error: 'A read-only calendar cannot be a write destination' }, { status: 409 })
  }

  if ((parsed.data.is_write_default === true || parsed.data.use_for_availability === true)
    && !effectiveSyncEnabled) {
    return NextResponse.json({ error: 'Enable this calendar before using it for writes or availability' }, { status: 409 })
  }

  const calendarPatch = {
    ...(parsed.data.sync_enabled !== undefined ? { sync_enabled: parsed.data.sync_enabled } : {}),
    ...(parsed.data.sync_enabled === false
      ? { is_write_default: false, use_for_availability: false }
      : {
          ...(parsed.data.is_write_default !== undefined ? { is_write_default: parsed.data.is_write_default } : {}),
          ...(parsed.data.use_for_availability !== undefined ? { use_for_availability: parsed.data.use_for_availability } : {}),
        }),
    updated_at: new Date().toISOString(),
  }
  const { error: updateError } = await (supabase as any)
    .from('external_calendars')
    .update(calendarPatch)
    .eq('id', id)
    .eq('user_id', user.id)

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  if (parsed.data.sync_enabled !== undefined) {
    // Hide (or restore) already-synced events for this calendar right away.
    let eventsUpdate = (supabase as any)
      .from('external_events')
      .update({ is_stale: !parsed.data.sync_enabled, updated_at: new Date().toISOString() })
      .eq('user_id', user.id)
      .eq('external_calendar_id', calendar.external_id)
    if (provider) eventsUpdate = eventsUpdate.eq('provider', provider)
    const { error: eventsError } = await eventsUpdate
    if (eventsError) {
      return NextResponse.json(
        { error: `Calendar updated, but event visibility update failed: ${eventsError.message}` },
        { status: 500 },
      )
    }
  }

  return NextResponse.json({
    success: true,
    calendar: { ...calendar, ...calendarPatch },
  })
}
