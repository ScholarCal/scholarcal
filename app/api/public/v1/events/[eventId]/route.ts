import { CreditError, type CreditHold, reserveEvent } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { getAccessibleEventForUser } from '@/lib/sharedCalendars/access'
import { resolveCalendarTarget, toAgentEventView } from '@/lib/events/agentEvents'
import { PERSONAL_CALENDAR_ID } from '@/lib/calendars/agentCalendars'
import { DELETE as cancelEvent, PATCH as updateEvent } from '@/app/api/events/route'
import { meterAgentEventChange } from '@/lib/credits/meterCheckpoints'
import { agentCancelChangesEvent, agentUpdateChangesEvent, agentUpdateRaced } from '@/lib/credits/agentEventChange'

export const dynamic = 'force-dynamic'

const eventIdSchema = z.string().uuid()

const patchSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  start_time: z.string().datetime().optional(),
  end_time: z.string().datetime().optional(),
  all_day: z.boolean().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).nullable().optional(),
  /** Move the event to "personal" or a shared calendar id from GET /calendars. */
  calendar_id: z.union([z.literal(PERSONAL_CALENDAR_ID), z.string().uuid()]).optional(),
  /** Schedule over a conflict. Only with the owner's explicit approval. */
  force: z.boolean().optional().default(false),
  /** Retrying with the same key is not applied twice. */
  idempotency_key: z.string().uuid().optional(),
}).strict()

type EventParams = { params: Promise<{ eventId: string }> }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Principal = { db: any; userId: string }

/**
 * Owner check shared by every verb. Somebody else's personal event, or an
 * event on a shared calendar the user cannot see, is 404 — a 403 would
 * confirm the id exists (API-001). Viewer access to a shared calendar is 403.
 */
async function loadOwnedEvent(principal: Principal, eventId: string, forWrite: boolean) {
  const access = await getAccessibleEventForUser(principal.db, principal.userId, eventId)
  if (!access.event || !access.canRead) {
    return { ok: false as const, response: NextResponse.json({ error: 'Event not found', code: 'EVENT_NOT_FOUND' }, { status: 404 }) }
  }
  if (forWrite && !access.canWrite) {
    return { ok: false as const, response: NextResponse.json({ error: 'This event is read-only for you', code: 'EVENT_WRITE_FORBIDDEN' }, { status: 403 }) }
  }
  return { ok: true as const, access }
}

async function parseEventId(params: EventParams['params']) {
  return eventIdSchema.safeParse((await params).eventId)
}

/**
 * Delegate to the canonical session/API-key event route so updates and
 * cancellations keep its version check, command idempotency, live-availability
 * conflict check, reminder resync, provider replica propagation, audit row and
 * receipt. The original Authorization header is forwarded unchanged.
 */
async function delegate(handler: (request: Request) => Promise<Response>, request: Request, url: URL, init: RequestInit) {
  if(request.headers.get("authorization")?.startsWith("Bearer sc_at_")) url.pathname=new URL(request.url).pathname
  const response = await handler(new Request(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: request.headers.get('authorization') ?? '',
    },
  }))
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null
  return { response, payload }
}

/** GET /api/public/v1/events/{eventId} (agent:read) */
export async function GET(request: Request, { params }: EventParams) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  const eventId = await parseEventId(params)
  if (!eventId.success) return NextResponse.json({ error: 'Invalid event id' }, { status: 400 })

  try {
    const loaded = await loadOwnedEvent(auth.principal, eventId.data, false)
    if (!loaded.ok) return loaded.response
    return NextResponse.json({ success: true, data: toAgentEventView(loaded.access.event) })
  } catch (error) {
    console.error('[public.events.get]', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Event could not be loaded' }, { status: 500 })
  }
}

/** PATCH /api/public/v1/events/{eventId} (agent:write) — update or move an event. */
export async function PATCH(request: Request, { params }: EventParams) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal
  const eventId = await parseEventId(params)
  if (!eventId.success) return NextResponse.json({ error: 'Invalid event id' }, { status: 400 })

  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }
  const { force, idempotency_key, calendar_id, ...fields } = parsed.data
  if (Object.keys(fields).length === 0 && calendar_id === undefined) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  let hold: CreditHold | null = null
  try {
    const loaded = await loadOwnedEvent(auth.principal, eventId.data, true)
    if (!loaded.ok) return loaded.response

    let sharedCalendarMove: { shared_calendar_id: string | null } | Record<string, never> = {}
    if (calendar_id !== undefined) {
      // Moving re-homes the row; only its creator may do that, otherwise an
      // editor could pull a collaborator's event into the collaborator's
      // Personal calendar.
      if (loaded.access.event.user_id !== userId) {
        return NextResponse.json({
          error: 'Only events you created can be moved between calendars',
          code: 'EVENT_MOVE_FORBIDDEN',
        }, { status: 403 })
      }
      const target = await resolveCalendarTarget(db, userId, calendar_id, true)
      if (!target.ok) return NextResponse.json({ error: target.error, code: target.code }, { status: target.status })
      sharedCalendarMove = { shared_calendar_id: target.sharedCalendarId }
    }

    // Read before the write: an update that changes nothing is a no-op for the meter.
    const changesEvent = agentUpdateChangesEvent(
      loaded.access.event as Record<string, unknown>,
      fields,
      'shared_calendar_id' in sharedCalendarMove ? sharedCalendarMove.shared_calendar_id : undefined,
    )
    hold = await reserveEvent(userId, auth.principal.keyId, 'update', idempotency_key,
      (loaded.access.event as Record<string, unknown>).recurrence_rule, changesEvent)
    const { response, payload } = await delegate(updateEvent, request, new URL('/api/events', request.url), {
      method: 'PATCH',
      body: JSON.stringify({
        id: eventId.data,
        ...fields,
        ...sharedCalendarMove,
        availability_override: force,
        ...(idempotency_key ? { command_id: idempotency_key } : {}),
      }),
    })
    if (!response.ok || !payload) {
      return NextResponse.json(payload ?? { error: 'Event could not be updated' }, { status: response.ok ? 500 : response.status })
    }
    // CRD-001 shadow meter: replays and unchanged fields are not a change. If
    // another write landed between our read and the delegated one, the stored
    // version skipped ahead and the pre-read cannot judge the change: count it.
    const raced = agentUpdateRaced(
      (loaded.access.event as { version?: unknown }).version,
      (payload.data as { version?: unknown } | null | undefined)?.version,
    )
    if (!payload.idempotent && (changesEvent || raced)) {
      if (hold) await hold.settle()
      else meterAgentEventChange({ userId, action: 'update', eventId: eventId.data, idempotencyKey: idempotency_key })
    }
    return NextResponse.json({
      success: true,
      ...(payload.idempotent ? { idempotent: true } : {}),
      data: payload.data ? toAgentEventView(payload.data) : null,
      receipt: payload.receipt ?? null,
      message: payload.message ?? null,
    })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    console.error('[public.events.update]', { userId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Event could not be updated' }, { status: 500 })
  } finally {
    await hold?.release()
  }
}

/**
 * DELETE /api/public/v1/events/{eventId}[?idempotency_key=uuid] (agent:write)
 * Cancels the event (soft delete, status=canceled). Canceling a recurring
 * series root also cancels its occurrences; canceling one occurrence leaves
 * the rest of the series alone.
 */
export async function DELETE(request: Request, { params }: EventParams) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { userId } = auth.principal
  const eventId = await parseEventId(params)
  if (!eventId.success) return NextResponse.json({ error: 'Invalid event id' }, { status: 400 })

  const idempotencyKey = new URL(request.url).searchParams.get('idempotency_key')
  if (idempotencyKey !== null && !eventIdSchema.safeParse(idempotencyKey).success) {
    return NextResponse.json({ error: 'idempotency_key must be a UUID' }, { status: 400 })
  }

  let hold: CreditHold | null = null
  try {
    const loaded = await loadOwnedEvent(auth.principal, eventId.data, true)
    if (!loaded.ok) return loaded.response

    const changesEvent = agentCancelChangesEvent(loaded.access.event as Record<string, unknown>)
    const target = new URL('/api/events', request.url)
    target.searchParams.set('id', eventId.data)
    if (idempotencyKey) target.searchParams.set('command_id', idempotencyKey)
    hold = await reserveEvent(userId, auth.principal.keyId, 'cancel', idempotencyKey,
      (loaded.access.event as Record<string, unknown>).recurrence_rule, changesEvent)
    const { response, payload } = await delegate(cancelEvent, request, target, { method: 'DELETE' })
    if (!response.ok || !payload) {
      return NextResponse.json(payload ?? { error: 'Event could not be canceled' }, { status: response.ok ? 500 : response.status })
    }
    if (!payload.idempotent && changesEvent) {
      if (hold) await hold.settle()
      else meterAgentEventChange({ userId, action: 'cancel', eventId: eventId.data, idempotencyKey })
    }
    return NextResponse.json({
      success: true,
      ...(payload.idempotent ? { idempotent: true } : {}),
      data: payload.data ? toAgentEventView(payload.data) : { id: eventId.data, status: 'canceled' },
      receipt: payload.receipt ?? null,
      message: payload.message ?? null,
    })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    console.error('[public.events.cancel]', { userId, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Event could not be canceled' }, { status: 500 })
  } finally {
    await hold?.release()
  }
}
