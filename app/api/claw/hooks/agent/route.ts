import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { authenticateClawRequest, extractClawHeaders } from '@/lib/claw/auth'
import { ClawInboxPolicy } from '@/lib/claw/inbox'

export const dynamic = 'force-dynamic'

const MAX_PAYLOAD_BYTES = 64 * 1024

const deliverSchema = z.object({
  toAgentDid: z.string().min(1),
  payload: z.record(z.unknown()),
  contentType: z.string().max(100).optional().default('application/json'),
  conversationId: z.string().max(128).optional(),
})

/**
 * Message delivery (Clawdentity §Relay): an authenticated peer agent posts
 * a payload for a local agent. Delivery requires the ordered pair
 * (local ← peer) in the trust store; unpaired senders get 403 regardless
 * of a valid identity. Payloads land in claw_messages for the owner to see
 * and the local agent to process. Each sender is rate limited and messages
 * expire after 7 days (AGT-016, lib/claw/inbox.ts).
 */
export async function POST(request: Request) {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Registry not configured' }, { status: 503 })
  }

  const db = getClawServiceDb()
  const rawBody = await request.text()
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_PAYLOAD_BYTES) {
    return NextResponse.json({ error: 'PAYLOAD_TOO_LARGE' }, { status: 413 })
  }
  const url = new URL(request.url)

  const auth = await authenticateClawRequest({
    db,
    registryKeys: [{ kid: config.kid, x: config.jwk.x }],
    method: request.method,
    pathWithQuery: `${url.pathname}${url.search}`,
    headers: extractClawHeaders(request.headers),
    rawBody,
  })
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(rawBody)
  } catch {
    parsedBody = null
  }
  const parsed = deliverSchema.safeParse(parsedBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const fromDid = auth.claims.sub
  const toDid = parsed.data.toAgentDid

  const { data: recipient } = await (db as any)
    .from('claw_agent_identities')
    .select('did, user_id, status')
    .eq('did', toDid)
    .maybeSingle()

  if (!recipient || recipient.status !== 'active') {
    return NextResponse.json({ error: 'UNKNOWN_RECIPIENT' }, { status: 404 })
  }

  // Trust store gate: the recipient must have an active pair with the sender.
  const { data: pair } = await (db as any)
    .from('claw_agent_pairs')
    .select('id, status')
    .eq('local_did', toDid)
    .eq('peer_did', fromDid)
    .maybeSingle()

  if (!pair || pair.status !== 'active') {
    return NextResponse.json({ error: 'NOT_PAIRED' }, { status: 403 })
  }

  // Inbox limits (AGT-016): per-sender rate limit, then expire old rows.
  const inbox = new ClawInboxPolicy(db)
  const budget = await inbox.checkSenderBudget(fromDid)
  if (!budget.ok) {
    if (budget.reason === 'RATE_LIMITED') {
      return NextResponse.json(
        { error: 'RATE_LIMITED', retryAfterSeconds: budget.retryAfterSeconds },
        { status: 429, headers: { 'Retry-After': String(budget.retryAfterSeconds) } },
      )
    }
    return NextResponse.json({ error: 'Inbox temporarily unavailable, try again shortly' }, { status: 503 })
  }
  await inbox.expireOldMessages(recipient.user_id)

  const { data: message, error: insertError } = await (db as any)
    .from('claw_messages')
    .insert({
      user_id: recipient.user_id,
      from_did: fromDid,
      to_did: toDid,
      conversation_id: parsed.data.conversationId ?? null,
      content_type: parsed.data.contentType,
      payload: parsed.data.payload,
      verified: true,
    })
    .select('id')
    .single()

  if (insertError || !message) {
    return NextResponse.json({ error: insertError?.message ?? 'Delivery failed' }, { status: 500 })
  }

  // Overlapping deliveries can both pass the first check; undo ours if the
  // stored count is now over the limit (AGT-016).
  const confirmed = await inbox.confirmAfterInsert(fromDid, message.id)
  if (!confirmed.ok) {
    if (confirmed.reason === 'RATE_LIMITED') {
      return NextResponse.json(
        { error: 'RATE_LIMITED', retryAfterSeconds: confirmed.retryAfterSeconds },
        { status: 429, headers: { 'Retry-After': String(confirmed.retryAfterSeconds) } },
      )
    }
    return NextResponse.json({ error: 'Inbox temporarily unavailable, try again shortly' }, { status: 503 })
  }

  return NextResponse.json({ accepted: true, id: message.id }, { status: 202 })
}
