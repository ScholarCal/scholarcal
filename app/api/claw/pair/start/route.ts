import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { authenticateClawRequest, extractClawHeaders } from '@/lib/claw/auth'
import { issuePairingTicket } from '@/lib/claw/pairing'

export const dynamic = 'force-dynamic'

const startSchema = z.object({
  humanName: z.string().min(1).max(64),
  agentName: z.string().min(1).max(64).optional(),
  ttlSeconds: z.number().int().positive().optional(),
  contactEmail: z.string().email(),
})

/**
 * Pairing ceremony step 1 (Clawdentity §Trust Establishment): the initiator
 * agent requests a short-lived ticket to hand to the responder out-of-band.
 * Ownership is verified registry-side: the AIT's ownerDid must own the
 * initiating agent, or the request is rejected with 403.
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

  const parsed = startSchema.safeParse(rawBody ? JSON.parse(rawBody) : {})
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  // Ownership check: the authenticated agent must be a registered identity
  // whose owner matches the AIT's ownerDid.
  const { data: identity } = await (db as any)
    .from('claw_agent_identities')
    .select('did, owner_did, name, status')
    .eq('did', auth.claims.sub)
    .maybeSingle()

  if (!identity || identity.status !== 'active' || identity.owner_did !== auth.claims.ownerDid) {
    return NextResponse.json({ error: 'OWNERSHIP_NOT_VERIFIED' }, { status: 403 })
  }

  const { ticket, expiresAt } = await issuePairingTicket({
    proxyJwk: config.jwk,
    kid: config.kid,
    issuer: config.issuer,
    initiator: {
      did: identity.did,
      agentName: parsed.data.agentName ?? identity.name,
      humanName: parsed.data.humanName,
      proxyOrigin: config.issuer,
      contactEmail: parsed.data.contactEmail.toLowerCase(),
    },
    ttlSeconds: parsed.data.ttlSeconds,
  })

  return NextResponse.json({ ticket, expiresAt })
}
