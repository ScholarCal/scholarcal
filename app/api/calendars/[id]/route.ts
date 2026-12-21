import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

const updateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
  description: z.string().max(500).optional(),
  calendar_type: z.enum(['personal', 'collaborative', 'work']).optional(),
  default_member_visibility: z.boolean().optional(),
  can_view_owner_calendar: z.boolean().optional(),
})

/**
 * PATCH /api/calendars/:id — update settings for a calendar or membership
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { name, color, description, calendar_type, default_member_visibility, can_view_owner_calendar } = parsed.data

  // Fetch the calendar first
  const { data: calendar } = await (supabase as any)
    .from('shared_calendars')
    .select('*')
    .eq('id', calendarId)
    .single()

  if (!calendar) {
    return NextResponse.json({ error: 'Calendar not found' }, { status: 404 })
  }

  const isOwner = calendar.owner_id === user.id

  // If updating calendar properties, user must be the owner
  if (name !== undefined || color !== undefined || description !== undefined || calendar_type !== undefined || default_member_visibility !== undefined) {
    if (!isOwner) {
      return NextResponse.json({ error: 'Only owners can update calendar settings' }, { status: 403 })
    }

    const { error: updateCalError } = await (supabase as any)
      .from('shared_calendars')
      .update({
        ...(name !== undefined && { name }),
        ...(color !== undefined && { color }),
        ...(description !== undefined && { description }),
        ...(calendar_type !== undefined && { calendar_type }),
        ...(default_member_visibility !== undefined && { default_member_visibility }),
      })
      .eq('id', calendarId)

    if (updateCalError) {
      return NextResponse.json({ error: updateCalError.message }, { status: 500 })
    }
  }

  // If updating personal membership properties
  if (can_view_owner_calendar !== undefined) {
    // Find the membership for this user
    const { data: membership } = await (supabase as any)
      .from('shared_calendar_members')
      .select('id')
      .eq('calendar_id', calendarId)
      .eq('user_id', user.id)
      .single()

    if (!membership) {
      return NextResponse.json({ error: 'Membership not found' }, { status: 404 })
    }

    const { error: updateMemberError } = await (supabase as any)
      .from('shared_calendar_members')
      .update({ can_view_owner_calendar })
      .eq('id', membership.id)

    if (updateMemberError) {
      return NextResponse.json({ error: updateMemberError.message }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}

/**
 * DELETE /api/calendars/:id — delete calendar (if owner) or leave calendar (if member)
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data: calendar } = await (supabase as any)
    .from('shared_calendars')
    .select('owner_id')
    .eq('id', calendarId)
    .single()

  if (!calendar) {
    return NextResponse.json({ error: 'Calendar not found' }, { status: 404 })
  }

  if (calendar.owner_id === user.id) {
    // Delete the calendar (cascading deletes will remove members in DB)
    const { error: deleteError } = await (supabase as any)
      .from('shared_calendars')
      .delete()
      .eq('id', calendarId)

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 })
    }
  } else {
    // Leave the calendar
    const { error: leaveError } = await (supabase as any)
      .from('shared_calendar_members')
      .delete()
      .eq('calendar_id', calendarId)
      .eq('user_id', user.id)

    if (leaveError) {
      return NextResponse.json({ error: leaveError.message }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}
