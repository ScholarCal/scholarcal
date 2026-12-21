import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { authenticateClawRequest, extractClawHeaders } from '@/lib/claw/auth'
import { verifyPairingTicket } from '@/lib/claw/pairing'

export const dynamic = 'force-dynamic'

const confirmSchema = z.object({
  ticket: z.string().min(1),
  humanName: z.string().min(1).max(64),
  agentName: z.string().min(1).max(64).optional(),
  contactEmail: z.string().email(),
})

/**
 * Pairing ceremony step 2: the responder presents the initiator's ticket.
 * On success the ordered pair lands in the trust store — and when both
 * agents live on this proxy, the mirror row is stored too, so either side
 * can message the other.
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
  const parsed = confirmSchema.safeParse(parsedBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  let ticketClaims
  try {
    ticketClaims = await verifyPairingTicket({
      ticket: parsed.data.ticket,
      proxyKeys: [{ kid: config.kid, x: config.jwk.x }],
    })
  } catch {
    return NextResponse.json({ error: 'INVALID_OR_EXPIRED_TICKET' }, { status: 400 })
  }

  const initiator = ticketClaims.initiator
  if (initiator.did === auth.claims.sub) {
    return NextResponse.json({ error: 'CANNOT_PAIR_WITH_SELF' }, { status: 400 })
  }

  // The responder must be a local identity owned by the AIT's owner.
  const { data: responder } = await (db as any)
    .from('claw_agent_identities')
    .select('did, owner_did, name, status, user_id')
    .eq('did', auth.claims.sub)
    .maybeSingle()

  if (!responder || responder.status !== 'active' || responder.owner_did !== auth.claims.ownerDid) {
    return NextResponse.json({ error: 'OWNERSHIP_NOT_VERIFIED' }, { status: 403 })
  }

  const responderAgentName = parsed.data.agentName ?? responder.name

  const pairRows = [
    {
      user_id: responder.user_id,
      local_did: responder.did,
      peer_did: initiator.did,
      peer_agent_name: initiator.agentName,
      peer_human_name: initiator.humanName,
      peer_proxy_origin: initiator.proxyOrigin ?? null,
      peer_contact_email: initiator.contactEmail?.toLowerCase() ?? null,
    },
  ]

  // If the initiator also lives on this proxy, store the mirror row.
  const { data: initiatorIdentity } = await (db as any)
    .from('claw_agent_identities')
    .select('did, user_id, status')
    .eq('did', initiator.did)
    .maybeSingle()

  if (initiatorIdentity && initiatorIdentity.status === 'active') {
    pairRows.push({
      user_id: initiatorIdentity.user_id,
      local_did: initiator.did,
      peer_did: responder.did,
      peer_agent_name: responderAgentName,
      peer_human_name: parsed.data.humanName,
      peer_proxy_origin: config.issuer,
      peer_contact_email: parsed.data.contactEmail.toLowerCase(),
    })
  }

  const { error: upsertError } = await (db as any)
    .from('claw_agent_pairs')
    .upsert(pairRows, { onConflict: 'local_did,peer_did', ignoreDuplicates: true })

  if (upsertError) {
    return NextResponse.json({ error: upsertError.message }, { status: 500 })
  }

  return NextResponse.json({
    paired: true,
    localDid: responder.did,
    peer: {
      did: initiator.did,
      agentName: initiator.agentName,
      humanName: initiator.humanName,
    },
  })
}
