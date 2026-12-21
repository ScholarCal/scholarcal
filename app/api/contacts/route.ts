import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isCompleteEmail, normalizeEmail } from '@/lib/validation/email'
import { enqueueContactNotification } from '@/lib/notifications/contactNotifications'

export const dynamic = 'force-dynamic'

// PROTECTED SURFACE — do not change this without doing X.
// Invariant: the `lookup_email` check only ever reveals whether an address is
// registered on ScholarCal — never connection, block, or pending-request
// state — and is rate-limited per authenticated user so it cannot be used as
// a bulk enumeration oracle.
// Governing requirement(s): CON-006, CON-008 (docs/spec/agents-contacts.md)
// Regression tests: app/api/contacts/route.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11 —
// amend the requirement, update acceptance-matrix.md, then capabilities.yaml.

// GET — list/search contacts for the authenticated user
export async function GET(req: Request) {
  const auth = await authenticateRequest(req)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const url = new URL(req.url)

  if (url.searchParams.has('lookup_email')) {
    const rawEmail = url.searchParams.get('lookup_email') ?? ''
    if (!isCompleteEmail(rawEmail)) {
      return NextResponse.json({ error: 'A complete, valid email address is required' }, { status: 400 })
    }

    // Deployment-wide and atomic: unlike a module-level Map, this budget is
    // shared by every Vercel function instance serving the authenticated user.
    const { data: withinBudget, error: budgetError } = await (supabase as any)
      .rpc('consume_contact_lookup_budget')
    if (budgetError) {
      console.error('[contacts.lookup.rate-limit]', {
        userId: user.id,
        code: budgetError.code,
        message: budgetError.message,
      })
      return NextResponse.json({
        error: 'Registration lookup is temporarily unavailable.',
        code: 'CONTACT_LOOKUP_RATE_LIMIT_UNAVAILABLE',
      }, { status: 503 })
    }
    if (withinBudget !== true) {
      return NextResponse.json({ error: 'Too many lookups. Please wait a moment and try again.' }, { status: 429 })
    }

    const email = normalizeEmail(rawEmail)
    const admin = createAdminClient()
    const { data: registeredUserId, error: lookupError } = await (admin as any)
      .rpc('get_supabase_user_id_by_email', { p_email: email })
    if (lookupError) {
      console.error('[contacts.lookup.registration]', {
        userId: user.id,
        code: lookupError.code,
        message: lookupError.message,
      })
      return NextResponse.json({
        error: 'Registration lookup is temporarily unavailable.',
        code: 'CONTACT_LOOKUP_UNAVAILABLE',
      }, { status: 503 })
    }

    return NextResponse.json({ email, is_scholarcal_user: Boolean(registeredUserId) })
  }

  const search = url.searchParams.get('q')?.slice(0, 255) ?? null
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 100)

  let query = supabase
    .from('contacts')
    .select('id, name, email, phone, role, organization, notes, birthday, meeting_count, email_count, last_contacted_at, created_at')
    .eq('user_id', user.id)
    .order('name', { ascending: true })
    .limit(limit)

  if (search) {
    query = query.ilike('name', `%${search}%`)
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ contacts: data ?? [] })
}

const createSchema = z.object({
  name: z.string().min(1).max(200),
  email: z.string().email().optional().nullable(),
  phone: z.string().max(30).optional().nullable(),
  role: z.string().max(100).optional().nullable(),
  organization: z.string().max(200).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  // YYYY-MM-DD. Shown on the owner's calendar every year (lib/calendar/birthdayEvents).
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional().nullable(),
})

// POST — create a new contact
export async function POST(req: Request) {
  const auth = await authenticateRequest(req)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const contact = {
    user_id: user.id,
    ...parsed.data,
    name: parsed.data.name.trim(),
    email: parsed.data.email?.trim().toLowerCase() || null,
  }

  const { data, error } = await (supabase as any)
    .from('contacts')
    .insert(contact)
    .select()
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'A contact with this email already exists' }, { status: 409 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const { data: requestStatus, error: requestError } = await (supabase as any).rpc('queue_contact_connection_request', {
    p_contact_id: (data as { id: string }).id,
  })

  // The RPC intentionally returns no recipient/request identifiers. Resolve
  // the participant-owned row only after it reports a new request, then hand
  // the cross-user queue write to the server-only notification helper.
  if (
    !requestError
    && requestStatus
    && typeof requestStatus === 'object'
    && (requestStatus as Record<string, unknown>).queued === true
  ) {
    try {
      const { data: queuedRequest, error: queuedRequestError } = await (supabase as any)
        .from('contact_connection_requests')
        .select('id, recipient_user_id, requester_name')
        .eq('requester_user_id', user.id)
        .eq('requester_contact_id', (data as { id: string }).id)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (queuedRequestError) throw new Error(queuedRequestError.message)
      if (queuedRequest?.id && queuedRequest?.recipient_user_id) {
        await enqueueContactNotification({
          type: 'contact_request_received',
          target: { userId: queuedRequest.recipient_user_id, entityId: queuedRequest.id },
          peerName: queuedRequest.requester_name
            || user.user_metadata?.full_name
            || user.email
            || 'Someone',
        })
      }
    } catch (notificationError) {
      console.error('[contacts.notify] Failed to enqueue notification:', notificationError)
    }
  }

  return NextResponse.json({
    contact: data,
    connection_request: requestError ? 'retry_required' : 'queued_if_registered',
    connection_request_status: requestStatus && typeof requestStatus === 'object' ? requestStatus : null,
  }, { status: 201 })
}
