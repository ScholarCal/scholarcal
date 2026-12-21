import { CreditError, type CreditHold, reserveEvent } from '@/lib/credits/live'
import { publicConnectedEvents } from '@/lib/publicApi/connectedEvents'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { meterAgentEventChange } from '@/lib/credits/meterCheckpoints'
import { claimEventCommand, failEventCommand } from '@/lib/scheduling/eventCommands'
import { expandRecurrenceFromInstants, parseCoreRRule } from '@/lib/scheduling/recurrence'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { MAX_LIST_RANGE_MS, MAX_AGENT_EVENT_LIST, AGENT_EVENT_COLUMNS, listAgentEvents, resolveCalendarTarget, toAgentEventView } from '@/lib/events/agentEvents'
import { PERSONAL_CALENDAR_ID } from '@/lib/calendars/agentCalendars'
import { z } from 'zod'

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const calendarIdSchema = z.union([z.literal(PERSONAL_CALENDAR_ID), z.string().uuid()])

const eventCreateSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().optional(),
  location: z.string().optional(),
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  // Accepted for backward compatibility; events are always committed to the
  // ScholarCal ledger (user_events) — provider mirroring is a sync concern.
  provider: z.enum(['local', 'google', 'microsoft']).default('local'),
  force: z.boolean().optional().default(false),
  /** "personal" (default) or a shared calendar id from GET /calendars. */
  calendar_id: calendarIdSchema.nullable().optional(),
  /** RFC 5545 subset: FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL/BYDAY and COUNT or UNTIL (YEARLY may omit both). */
  recurrence_rule: z.string().trim().min(1).max(500).optional(),
  /** IANA zone the recurrence keeps wall-clock time in; defaults to the owner's timezone. */
  timezone: z.string().trim().min(1).max(64).refine(isValidTimezone, 'Unknown IANA timezone').optional(),
  /** Retrying with the same key returns the original event instead of a duplicate. */
  idempotency_key: z.string().uuid().optional(),
}).superRefine((value, context) => {
  if (Date.parse(value.end_time) <= Date.parse(value.start_time)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['end_time'], message: 'end_time must be after start_time' })
  }
  if (value.recurrence_rule) {
    try {
      parseCoreRRule(value.recurrence_rule)
    } catch (error) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recurrence_rule'],
        message: error instanceof Error ? error.message : 'Invalid recurrence rule',
      })
    }
  }
})

const listQuerySchema = z.object({
  start: z.string().datetime(),
  end: z.string().datetime(),
  calendar_id: calendarIdSchema.optional(),
})

export const dynamic = 'force-dynamic'

/**
 * GET /api/public/v1/events?start&end[&calendar_id] (agent:read)
 * Events overlapping the window, with ids, on Personal and the owner's
 * accessible shared calendars (or just the one calendar_id).
 */
export async function GET(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal

  const url = new URL(request.url)
  const parsed = listQuerySchema.safeParse({
    start: url.searchParams.get('start') ?? undefined,
    end: url.searchParams.get('end') ?? undefined,
    calendar_id: url.searchParams.get('calendar_id') ?? undefined,
  })
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid parameters', details: parsed.error.flatten() }, { status: 400 })
  }
  const span = Date.parse(parsed.data.end) - Date.parse(parsed.data.start)
  if (span <= 0 || span > MAX_LIST_RANGE_MS) {
    return NextResponse.json({ error: 'Event range must be positive and no longer than 92 days' }, { status: 400 })
  }

  try {
    let sharedCalendarId: string | null | undefined
    const personalOnly = parsed.data.calendar_id === PERSONAL_CALENDAR_ID
    if (parsed.data.calendar_id && !personalOnly) {
      const target = await resolveCalendarTarget(db, userId, parsed.data.calendar_id, false)
      if (!target.ok) return NextResponse.json({ error: target.error, code: target.code }, { status: target.status })
      sharedCalendarId = target.sharedCalendarId
    }
    const result = await listAgentEvents(db, userId, {
      start: parsed.data.start,
      end: parsed.data.end,
      sharedCalendarId,
      personalOnly,
    })
    if (url.searchParams.get('include_connected') === 'true' && !parsed.data.calendar_id) {
      const connected = await publicConnectedEvents(db, userId, parsed.data)
      const merged = [...result.events, ...connected.events].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))
      return NextResponse.json({
        success: true, data: merged.slice(0, MAX_AGENT_EVENT_LIST), connected_partial: connected.partial,
        truncated: result.truncated || merged.length > MAX_AGENT_EVENT_LIST,
      })
    }
    return NextResponse.json({ success: true, data: result.events, truncated: result.truncated })
  } catch (error) {
    console.error('[public.events.list]', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Events could not be loaded', code: 'EVENT_LIST_FAILED' }, { status: 500 })
  }
}

async function ownerTimezone(db: any, userId: string): Promise<string> {
  const { data } = await db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
  return typeof data?.timezone === 'string' && data.timezone && isValidTimezone(data.timezone) ? data.timezone : 'UTC'
}

/**
 * Bind the create command to its event. Best effort: if the receipt cannot be
 * written the event still exists and carries last_command_id until edited.
 */
async function completeCreateCommand(db: any, userId: string, idempotencyKey: string, eventId: string): Promise<void> {
  try {
    const { error } = await db.from('event_commands').update({
      user_event_id: eventId,
      status: 'committed',
      receipt: { state: 'committed', event_id: eventId, source: 'public_api' },
      updated_at: new Date().toISOString(),
    }).eq('user_id', userId).eq('idempotency_key', idempotencyKey)
    if (error) console.error('[public.events.create.receipt]', { userId, error: error.message })
  } catch (error) {
    console.error('[public.events.create.receipt]', { userId, error: error instanceof Error ? error.message : String(error) })
  }
}

export async function POST(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = eventCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const idempotencyKey = parsed.data.idempotency_key
  // The create's idempotency key lives in an immutable owner-scoped
  // event_commands row whose user_event_id survives later PATCH/DELETE
  // commands (which overwrite user_events.last_command_id). Retries resolve
  // through that row, so create→update→retry and create→cancel→retry replay
  // the original event instead of inserting a new one.
  let claimedCommand = false
  if (idempotencyKey) {
    let claim: Awaited<ReturnType<typeof claimEventCommand>>
    try {
      claim = await claimEventCommand(supabase, {
        idempotencyKey,
        operation: 'create',
        trustedUserId: auth.userId,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('IDEMPOTENCY_KEY_OPERATION_MISMATCH')) {
        return NextResponse.json({
          error: 'idempotency_key was already used for a different event operation',
          code: 'IDEMPOTENCY_KEY_REUSED',
        }, { status: 409 })
      }
      console.error('[public.events.create.claim]', { userId: auth.userId, error: message })
      return NextResponse.json({ error: 'Event command could not be recorded', code: 'EVENT_COMMAND_FAILED' }, { status: 500 })
    }
    if (claim.state === 'in_progress') {
      return NextResponse.json({
        error: 'This event creation is already being processed.',
        code: 'COMMAND_IN_PROGRESS',
      }, { status: 409 })
    }
    if (claim.state === 'replayed') {
      const { data: replayed, error: replayError } = claim.eventId
        ? await (supabase as any)
          .from('user_events')
          .select(AGENT_EVENT_COLUMNS)
          .eq('id', claim.eventId)
          .eq('user_id', auth.userId)
          .maybeSingle()
        : { data: null, error: null }
      if (replayError) {
        return NextResponse.json({
          error: 'Could not load the event for this idempotency key. Retry the request.',
          code: 'REPLAY_LOOKUP_FAILED',
        }, { status: 503 })
      }
      return NextResponse.json({
        success: true,
        idempotent: true,
        data: replayed ? toAgentEventView(replayed) : null,
        ...(replayed ? {} : { message: 'This create already completed; the event no longer exists.' }),
      }, { status: 200 })
    }
    claimedCommand = !claim.compatibilityMode

    // Legacy fallback for creates committed before command receipts were
    // recorded (or deployments without the claim RPC): the event still
    // carries the key until another command overwrites it.
    const { data: legacy } = await (supabase as any)
      .from('user_events')
      .select(AGENT_EVENT_COLUMNS)
      .eq('user_id', auth.userId)
      .eq('last_command_id', idempotencyKey)
      .maybeSingle()
    if (legacy) {
      if (claimedCommand) await completeCreateCommand(supabase, auth.userId, idempotencyKey, legacy.id)
      return NextResponse.json({ success: true, idempotent: true, data: toAgentEventView(legacy) }, { status: 200 })
    }
  }
  const failCommand = async (error: string) => {
    if (claimedCommand && idempotencyKey) {
      await failEventCommand(supabase, { idempotencyKey, error, userId: auth.userId }).catch(() => undefined)
    }
  }

  const target = await resolveCalendarTarget(supabase, auth.userId, parsed.data.calendar_id, true)
  if (!target.ok) {
    await failCommand(target.error)
    return NextResponse.json({ error: target.error, code: target.code }, { status: target.status })
  }

  let occurrences: Array<{ start_time: string; end_time: string }> | undefined
  if (parsed.data.recurrence_rule) {
    const timezone = parsed.data.timezone ?? await ownerTimezone(supabase, auth.userId)
    try {
      occurrences = expandRecurrenceFromInstants({
        start: parsed.data.start_time,
        end: parsed.data.end_time,
        timezone,
        recurrenceRule: parsed.data.recurrence_rule,
      })
    } catch (error) {
      await failCommand(error instanceof Error ? error.message : 'Invalid recurrence rule')
      return NextResponse.json({
        error: error instanceof Error ? error.message : 'Invalid recurrence rule',
        code: 'RECURRENCE_INVALID',
      }, { status: 400 })
    }
  }
  // The series root is the first generated occurrence (the first date on or
  // after start_time that matches the rule).
  const first = occurrences?.[0] ?? { start_time: parsed.data.start_time, end_time: parsed.data.end_time }

  let hold: CreditHold | null = null
  let result: Awaited<ReturnType<typeof commitEvent>>
  try {
    hold = await reserveEvent(auth.userId, auth.keyId, 'create', idempotencyKey, parsed.data.recurrence_rule)
    result = await commitEvent(supabase, {
    userId: auth.userId,
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    location: parsed.data.location ?? null,
    start_time: first.start_time,
    end_time: first.end_time,
    source: 'api',
    force: parsed.data.force,
    sharedCalendarId: target.sharedCalendarId,
    ...(parsed.data.recurrence_rule ? { recurrence_rule: parsed.data.recurrence_rule, occurrences } : {}),
    ...(idempotencyKey ? { commandId: idempotencyKey } : {}),
    })
  } catch (error) {
    await hold?.release()
    await failCommand(error instanceof Error ? error.message : 'Event commit failed')
    if (error instanceof CreditError) return error.response()
    throw error
  }

  if (!result.success) {
    await hold?.release()
    await failCommand(result.conflict ? 'EVENT_TIME_CONFLICT' : result.error)
    if (result.conflict) {
      return NextResponse.json(
        {
          error: 'Time conflict with an existing event. Pass force: true to schedule anyway.',
          conflicts: result.conflicts,
        },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: result.error }, { status: 500 })
  }
  if (claimedCommand && idempotencyKey) {
    await completeCreateCommand(supabase, auth.userId, idempotencyKey, result.eventId)
  }
  // CRD-001 shadow meter: one connected-agent change.
  if (hold) {
    try { await hold.settle() } catch (error) {
      if (error instanceof CreditError) return error.response()
      throw error
    }
  } else meterAgentEventChange({
    userId: auth.userId,
    action: 'create',
    eventId: result.eventId,
    idempotencyKey,
    occurrenceCount: occurrences?.length ?? 1,
  })

  return NextResponse.json(
    {
      success: true,
      data: {
        id: result.eventId,
        title: result.event.title,
        start_time: result.event.start_time,
        end_time: result.event.end_time,
        status: result.event.status,
        calendar_id: result.event.shared_calendar_id ?? target.sharedCalendarId ?? PERSONAL_CALENDAR_ID,
        recurrence_rule: result.event.recurrence_rule ?? null,
        occurrence_count: occurrences?.length ?? 1,
        conferencing: result.conferencing,
      },
    },
    { status: 201 },
  )
}
