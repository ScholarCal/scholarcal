import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { OrganizationCalendars } from '@/lib/organizations/calendars'
import { organizationErrorResponse } from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  name: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
  description: z.string().max(500).optional(),
  calendar_type: z.enum(['personal', 'collaborative', 'work']).default('collaborative'),
  default_member_visibility: z.boolean().default(false),
  /** ORG-003: create it as an organization calendar (owners/admins of that organization). */
  organization_id: z.string().uuid().optional(),
})

type OwnedCalendarRow = Record<string, unknown> & {
  shared_calendar_members?: Array<{ user_id: string; role: string; accepted_at: string | null }> | null
}

type CalendarMembershipRow = {
  role: string
  accepted_at: string | null
  can_view_owner_calendar: boolean
  shared_calendars: Record<string, unknown> | null
}

/**
 * GET /api/calendars — list calendars the user owns or is a member of
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  // Get calendars the user owns
  const { data: owned, error: ownedError } = await (supabase as any)
    .from('shared_calendars')
    .select('*, shared_calendar_members(user_id, role, accepted_at, can_view_owner_calendar)')
    .eq('owner_id', user.id)

  // Get calendars the user is a member of (but doesn't own)
  const { data: memberships, error: membershipsError } = await (supabase as any)
    .from('shared_calendar_members')
    .select('calendar_id, role, accepted_at, can_view_owner_calendar, shared_calendars(*)')
    .eq('user_id', user.id)
    .not('shared_calendars.owner_id', 'eq', user.id)

  if (ownedError || membershipsError) {
    const error = ownedError ?? membershipsError
    console.error('[shared-calendars.list]', {
      userId: user.id,
      code: error?.code,
      message: error?.message,
    })
    return NextResponse.json({
      error: 'Shared calendars could not be loaded.',
      code: 'SHARED_CALENDAR_LIST_FAILED',
    }, { status: 500 })
  }

  const ownedCalendars = ((owned ?? []) as OwnedCalendarRow[]).map(c => ({
    ...c,
    role: 'owner' as const,
    memberCount: c.shared_calendar_members?.length ?? 0,
  }))

  const memberCalendars = ((memberships ?? []) as CalendarMembershipRow[])
    .filter((membership) => membership.shared_calendars)
    .map((membership) => ({
      ...membership.shared_calendars,
      role: membership.role,
      accepted_at: membership.accepted_at,
      can_view_owner_calendar: membership.can_view_owner_calendar,
    }))

  const calendars = await withOrganizationNames(supabase, [...ownedCalendars, ...memberCalendars])
  return NextResponse.json({ calendars })
}

/**
 * PROTECTED SURFACE — keep calendar creation and owner membership atomic.
 * Invariant: a successful create cannot leave an ownerless or partially configured calendar.
 * Governing requirements: SHR-001..002 (docs/spec/agents-contacts.md)
 * Regression tests: app/api/calendars/sharedCalendarStability.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11.
 */
export async function POST(request: Request) {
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

  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  // ORG-003: check the organization permission BEFORE creating anything, so a
  // refused request never leaves a calendar behind.
  const organizationId = parsed.data.organization_id
  const organizationCalendars = organizationId
    ? new OrganizationCalendars(createAdminClient() as any)
    : null
  if (organizationCalendars && organizationId) {
    try {
      await organizationCalendars.assertCanAttach(user.id, organizationId)
    } catch (error) {
      return organizationErrorResponse(error, 'shared-calendars.create.organization', { userId: user.id, organizationId })
    }
  }

  const { data: calendarResult, error: insertError } = await (supabase as any).rpc('create_shared_calendar', {
    p_name: parsed.data.name,
    p_color: parsed.data.color ?? '#6366f1',
    p_description: parsed.data.description ?? null,
    p_calendar_type: parsed.data.calendar_type,
    p_default_member_visibility: parsed.data.default_member_visibility,
  })

  const calendar = Array.isArray(calendarResult) ? calendarResult[0] : calendarResult

  if (insertError || !calendar) {
    console.error('[shared-calendars.create]', {
      userId: user.id,
      code: insertError?.code,
      message: insertError?.message,
    })
    return NextResponse.json({
      error: insertError?.message ?? 'Failed to create calendar',
      code: insertError?.code === '22023' ? 'SHARED_CALENDAR_INVALID' : 'SHARED_CALENDAR_CREATE_FAILED',
    }, { status: insertError?.code === '22023' ? 400 : 500 })
  }

  if (organizationCalendars && organizationId) {
    // The RPC has no organization parameter: tag it with the service client
    // (permission checked above) and make every accepted member an editor.
    try {
      await organizationCalendars.attach(user.id, organizationId, calendar.id)
      return NextResponse.json({ calendar: { ...calendar, organization_id: organizationId } }, { status: 201 })
    } catch (error) {
      console.error('[shared-calendars.create.organization_attach_failed]', {
        userId: user.id,
        calendarId: calendar.id,
        organizationId,
        error: error instanceof Error ? error.message : String(error),
      })
      return NextResponse.json({
        calendar,
        organization: { attached: false, error: 'The calendar was created but could not be added to the organization. Add it from Settings > Organizations.' },
      }, { status: 201 })
    }
  }

  return NextResponse.json({ calendar }, { status: 201 })
}

/**
 * ORG-003/ORG-011: label organization calendars with their organization's
 * name. Reads go through the caller's client, so RLS shows a name only to
 * members of that organization.
 */
async function withOrganizationNames<T extends Record<string, unknown>>(supabase: unknown, calendars: T[]): Promise<Array<T & { organization_name?: string | null }>> {
  const ids = [...new Set(calendars
    .map((calendar) => calendar.organization_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (ids.length === 0) return calendars as Array<T & { organization_name?: string | null }>
  try {
    const { data } = await (supabase as any).from('organizations').select('id,name').in('id', ids)
    const names = new Map(((data ?? []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]))
    return calendars.map((calendar) => ({
      ...calendar,
      organization_name: typeof calendar.organization_id === 'string' ? names.get(calendar.organization_id) ?? null : null,
    }))
  } catch {
    return calendars as Array<T & { organization_name?: string | null }>
  }
}
