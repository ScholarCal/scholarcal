import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canWriteToSharedCalendar } from '@/lib/sharedCalendars/access'
import { newBookingSlug } from '@/lib/bookingLinks/slug'

export const dynamic = 'force-dynamic'

const rulesSchema = z.object({
  dayStartHour: z.number().int().min(0).max(23).optional(),
  dayEndHour: z.number().int().min(1).max(24).optional(),
  daysAhead: z.number().int().min(1).max(60).optional(),
  leadTimeHours: z.number().int().min(0).max(168).optional(),
}).strict().nullable().optional()

const createSchema = z.object({
  destination_kind: z.enum(['personal', 'shared', 'external']).default('personal'),
  shared_calendar_id: z.string().uuid().nullable().optional(),
  external_calendar_id: z.string().uuid().nullable().optional(),
  duration_minutes: z.number().int().min(15).max(240).default(30),
  availability_rules: rulesSchema,
}).superRefine((value, context) => {
  if (value.destination_kind === 'shared' && !value.shared_calendar_id) context.addIssue({ code: z.ZodIssueCode.custom, path: ['shared_calendar_id'], message: 'Choose a shared calendar.' })
  if (value.destination_kind === 'external' && !value.external_calendar_id) context.addIssue({ code: z.ZodIssueCode.custom, path: ['external_calendar_id'], message: 'Choose a connected calendar.' })
  if (value.destination_kind === 'personal' && value.shared_calendar_id) context.addIssue({ code: z.ZodIssueCode.custom, path: ['shared_calendar_id'], message: 'Personal links cannot target a shared calendar.' })
  if (value.destination_kind === 'personal' && value.external_calendar_id) context.addIssue({ code: z.ZodIssueCode.custom, path: ['external_calendar_id'], message: 'Personal links cannot target a connected calendar.' })
  if (value.availability_rules?.dayStartHour !== undefined && value.availability_rules?.dayEndHour !== undefined && value.availability_rules.dayEndHour <= value.availability_rules.dayStartHour) context.addIssue({ code: z.ZodIssueCode.custom, path: ['availability_rules'], message: 'End time must be after start time.' })
})

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { data, error } = await (auth.supabase as any).from('booking_links').select('*').eq('owner_user_id', auth.user.id).order('created_at', { ascending: false })
  if (error) return NextResponse.json({ error: 'Booking links could not be loaded.' }, { status: 500 })
  return NextResponse.json({ links: data ?? [] })
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const parsed = createSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Check the booking-link settings.', details: parsed.error.flatten() }, { status: 400 })
  const input = parsed.data
  if (input.destination_kind === 'shared') {
    const access = await canWriteToSharedCalendar(auth.supabase as any, auth.user.id, input.shared_calendar_id!)
    if (!access.allowed) return NextResponse.json({ error: 'You cannot create bookings on that shared calendar.' }, { status: 403 })
  }
  if (input.destination_kind === 'external') {
    const { data: calendar } = await (auth.supabase as any).from('external_calendars').select('id,is_read_only,sync_enabled,calendar_integrations!inner(status)').eq('id', input.external_calendar_id!).eq('user_id', auth.user.id).maybeSingle()
    const integration = Array.isArray(calendar?.calendar_integrations) ? calendar.calendar_integrations[0] : calendar?.calendar_integrations
    if (!calendar || calendar.is_read_only === true || calendar.sync_enabled === false || integration?.status !== 'active') return NextResponse.json({ error: 'That connected calendar is unavailable or read-only.' }, { status: 403 })
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await (auth.supabase as any).from('booking_links').insert({
      owner_user_id: auth.user.id, slug: newBookingSlug(), destination_kind: input.destination_kind,
      shared_calendar_id: input.destination_kind === 'shared' ? input.shared_calendar_id : null,
      external_calendar_id: input.destination_kind === 'external' ? input.external_calendar_id : null,
      duration_minutes: input.duration_minutes, availability_rules: input.availability_rules ?? null,
    }).select('*').single()
    if (data) return NextResponse.json({ link: data, url: `https://scholarcal.com/book/${data.slug}` }, { status: 201 })
    if (error?.code !== '23505') return NextResponse.json({ error: 'Booking link could not be created.' }, { status: 500 })
  }
  return NextResponse.json({ error: 'Booking link could not be created. Try again.' }, { status: 503 })
}

// Deleting a booking link turns it off (is_active=false): the public page 404s and
// existing reservations stay on the calendar.
export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const id = new URL(request.url).searchParams.get('id')
  if (!id || !z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Choose a booking link to delete.' }, { status: 400 })
  const { data, error } = await (auth.supabase as any).from('booking_links').update({ is_active: false }).eq('id', id).eq('owner_user_id', auth.user.id).select('id').maybeSingle()
  if (error) return NextResponse.json({ error: 'Booking link could not be deleted.' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Booking link not found.' }, { status: 404 })
  return NextResponse.json({ deleted: true, id: data.id })
}
