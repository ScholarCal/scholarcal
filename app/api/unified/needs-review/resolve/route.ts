/**
 * POST /api/unified/needs-review/resolve
 * Body: { id: string, action: "accept" | "dismiss" }
 *
 * Resolves a single needs_review user_event.
 *
 * accept  — adopt external event values (title, start_time, end_time from the
 *            linked external_events row) then set status = 'confirmed'.
 * dismiss — keep current local values, set status = 'confirmed'.
 *
 * Both actions write an audit event and are scoped to the authenticated user.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const id: string = body?.id ?? ''
    const action: string = body?.action ?? ''

    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
    if (action !== 'accept' && action !== 'dismiss') {
      return NextResponse.json({ error: "action must be 'accept' or 'dismiss'" }, { status: 400 })
    }

    // ── Load the user_event (ownership check via user_id) ───────────────────
    const { data: userEvent, error: ueError } = await supabase
      .from('user_events')
      .select('id, title, start_time, end_time, status, user_id')
      .eq('id', id as never)
      .eq('user_id', user.id as never)
      .eq('status', 'needs_review' as never)
      .maybeSingle()

    if (ueError) {
      return NextResponse.json({ error: ueError.message }, { status: 500 })
    }
    if (!userEvent) {
      return NextResponse.json(
        { error: 'Event not found, not owned by you, or not in needs_review status' },
        { status: 404 }
      )
    }

    let updatePayload: Record<string, string> = { status: 'confirmed' }

    // ── Accept: adopt external values ────────────────────────────────────────
    if (action === 'accept') {
      const { data: link } = await supabase
        .from('event_links')
        .select('external_event_id')
        .eq('user_event_id', id as never)
        .eq('link_type', 'source' as never)
        .maybeSingle()

      if (link?.external_event_id) {
        const { data: ext } = await supabase
          .from('external_events')
          .select('title, start_time, end_time')
          .eq('id', link.external_event_id as never)
          .maybeSingle()

        if (ext) {
          updatePayload = {
            status: 'confirmed',
            title: typeof ext.title === 'string' ? ext.title : (userEvent as unknown as { title: string }).title,
            start_time: ext.start_time,
            end_time: ext.end_time,
          }
        }
      }
      // If no linked external event found, still confirm with original values
    }

    // ── Apply update ─────────────────────────────────────────────────────────
    const { error: updateError } = await supabase
      .from('user_events')
      .update(updatePayload as never)
      .eq('id', id as never)
      .eq('user_id', user.id as never)

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }

    // ── Audit (best-effort) ──────────────────────────────────────────────────
    await supabase.from('audit_events').insert({
      user_id: user.id,
      entity_type: 'user_event',
      entity_id: id,
      event_type: action === 'accept' ? 'review_accepted' : 'review_dismissed',
      actor_type: 'user',
      actor_id: user.id,
      payload: { action, previous_status: 'needs_review' },
    })

    return NextResponse.json({ id, status: 'confirmed', action })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
