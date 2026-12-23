import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { resolveContact } from '@/lib/contacts/resolve'
import { NegotiationEngine } from '@/lib/agent/negotiator'

export const dynamic = 'force-dynamic'

/**
 * POST /api/public/v1/meeting-requests (API-018, MCP-004)
 *
 * Asks a ScholarCal contact for a meeting through the same agent-to-agent
 * negotiation the in-app assistant uses ("send a meeting request to my
 * contact X"). The contact's agent gets the proposal and the contact accepts,
 * counters or declines; nothing is written to either calendar until they do.
 *
 * Outside agents used `create_event` for meetings with a contact, which only
 * writes to the caller's own calendar, so the other person never heard about
 * it. This route is the explicit door for that intent.
 *
 * Never sends email: a target that is not on ScholarCal comes back as
 * `not_sent` (the owner can send the held invite from the app).
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

const meetingRequestSchema = z.object({
  contact: z.string().trim().min(1).max(320),
  title: z.string().trim().min(1).max(255),
  duration_minutes: z.number().int().min(5).max(480),
  preferred_dates: z.array(z.string().regex(DATE, 'Use YYYY-MM-DD')).max(14).optional(),
  exact_time: z.string().regex(HHMM, 'Use 24-hour HH:MM in the owner\'s time zone').optional(),
  preferred_time_of_day: z.enum(['morning', 'afternoon', 'evening', 'night', 'any']).optional(),
  location: z.string().trim().max(500).optional(),
  conferencing: z.enum(['meet', 'zoom', 'teams']).optional(),
  message: z.string().trim().max(2000).optional(),
  idempotency_key: z.string().uuid(),
}).strict().superRefine((value, ctx) => {
  const dates = value.preferred_dates ?? []
  if (value.exact_time && dates.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['preferred_dates'], message: 'exact_time needs at least one preferred date' })
  }
  if (dates.length === 0 && !value.preferred_time_of_day) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['preferred_dates'], message: 'Give preferred_dates or preferred_time_of_day' })
  }
})

const RECEIPT_ENTITY = 'public.meeting_request'

function receiptId(userId: string, key: string): string {
  return `${userId}:${key}`
}

/**
 * Claim the idempotency key before anything is sent. Every call inserts its own
 * claim row, then reads all rows for the key: the oldest row (occurred_at, id)
 * wins. Two concurrent retries therefore agree on one winner without a unique
 * index, and the loser never contacts anyone.
 */
async function claimKey(db: any, userId: string, keyId: string | undefined, key: string): Promise<
  | { state: 'claimed'; rowId: string }
  | { state: 'replay'; receipt: Record<string, unknown> }
  | { state: 'in_progress' }
> {
  const entityId = receiptId(userId, key)
  const { data: mine, error } = await db.from('audit_events').insert({
    user_id: userId,
    entity_type: RECEIPT_ENTITY,
    entity_id: entityId,
    event_type: 'propose',
    actor_type: 'agent',
    actor_id: keyId ?? null,
    payload: { state: 'pending' },
  }).select('id').single()
  if (error || !mine?.id) throw new Error('Could not claim idempotency_key')

  const { data: rows } = await db
    .from('audit_events')
    .select('id, occurred_at, payload')
    .eq('user_id', userId)
    .eq('entity_type', RECEIPT_ENTITY)
    .eq('entity_id', entityId)
    .order('occurred_at', { ascending: true })
    .order('id', { ascending: true })
  const winner = (rows ?? [])[0]
  if (!winner || winner.id === mine.id) return { state: 'claimed', rowId: mine.id }

  await db.from('audit_events').delete().eq('id', mine.id).eq('user_id', userId).then(() => undefined, () => undefined)
  const receipt = winner.payload?.receipt
  return receipt && typeof receipt === 'object' ? { state: 'replay', receipt } : { state: 'in_progress' }
}

export async function POST(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId, keyId } = auth.principal

  const parsed = meetingRequestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }
  const input = parsed.data


  let targetEmail = input.contact
  let contactName: string | null = null
  if (!targetEmail.includes('@')) {
    const resolution = await resolveContact(db, userId, input.contact)
    if (!resolution.resolved) {
      const candidates = resolution.candidates ?? []
      return NextResponse.json({
        error: candidates.length ? 'CONTACT_AMBIGUOUS' : 'CONTACT_NOT_FOUND',
        message: candidates.length
          ? `More than one contact matches "${input.contact}". Pass one of their emails as contact.`
          : `No contact named "${input.contact}". Pass the person's email as contact.`,
        candidates: candidates.map(c => ({ name: c.name, email: c.email })),
      }, { status: candidates.length ? 409 : 404 })
    }
    if (!resolution.contact.email) {
      return NextResponse.json({
        error: 'CONTACT_HAS_NO_EMAIL',
        message: `Contact "${resolution.contact.name}" has no email saved. Pass their email as contact.`,
      }, { status: 422 })
    }
    targetEmail = resolution.contact.email
    contactName = resolution.contact.name
  }

  // A retried call, even one sent while the first is still running, must not
  // send the contact a second request.
  let claim: Awaited<ReturnType<typeof claimKey>>
  try {
    claim = await claimKey(db, userId, keyId, input.idempotency_key)
  } catch {
    return NextResponse.json({ error: 'Could not record the request. Retry with the same idempotency_key.' }, { status: 503 })
  }
  if (claim.state === 'replay') return NextResponse.json({ ...claim.receipt, idempotent: true }, { status: 200 })
  if (claim.state === 'in_progress') {
    return NextResponse.json({ error: 'IN_PROGRESS', message: 'A request with this idempotency_key is already being sent. Retry shortly with the same key.' }, { status: 409 })
  }
  const claimRowId = claim.rowId
  const release = () => db.from('audit_events').delete().eq('id', claimRowId).eq('user_id', userId).then(() => undefined, () => undefined)

  const result = await new NegotiationEngine(db as any).initiateMeetingNegotiation(userId, targetEmail, {
    title: input.title,
    durationMinutes: input.duration_minutes,
    preferredDates: input.preferred_dates ?? [],
    ...(input.exact_time ? { exactTime: input.exact_time } : {}),
    ...(input.preferred_time_of_day ? { preferredTimeOfDay: input.preferred_time_of_day } : {}),
    ...(input.location ? { location: input.location } : {}),
    ...(input.conferencing ? { conferencing: input.conferencing } : {}),
    ...(input.message ? { message: input.message } : {}),
  }, { requireEmailConfirmation: true })

  const base = { contact: { name: contactName, email: targetEmail }, message: result.message }
  let status: number
  let receipt: Record<string, unknown>
  switch (result.status) {
    case 'proposal_sent':
      status = 201
      receipt = { status: 'sent', ...base, negotiation_id: result.negotiationId ?? null, conversation_id: result.conversationId }
      break
    case 'auto_accepted':
      status = 201
      receipt = { status: 'accepted', ...base, conversation_id: result.conversationId }
      break
    case 'email_fallback':
    case 'email_fallback_pending':
      status = 200
      receipt = {
        status: 'not_sent',
        reason: 'NOT_ON_SCHOLARCAL',
        ...base,
        message: `${targetEmail} is not a connected ScholarCal user, so no agent request was sent and no email went out. The owner can invite them from the app.`,
      }
      break
    default:
      // Nothing was delivered (e.g. no free time in the window): free the key so
      // the agent can retry with another window.
      await release()
      return NextResponse.json({ status: 'not_sent', reason: 'NEGOTIATION_FAILED', ...base }, { status: 422 })
  }

  await db.from('audit_events')
    .update({ payload: { state: 'done', receipt } })
    .eq('id', claimRowId)
    .eq('user_id', userId)
    .then(() => undefined, () => undefined)

  return NextResponse.json(receipt, { status })
}
