import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { getOrProvisionPlatformAgent } from '@/lib/claw/platformAgent'
import { verifyPairingTicket } from '@/lib/claw/pairing'

export const dynamic = 'force-dynamic'

const schema = z.object({
  ticket: z.string().min(1),
  humanName: z.string().trim().min(1).max(64),
})

/**
 * POST /api/claw/ui/pair/confirm — session-authed redemption of a pairing
 * ticket. Writes the bilateral trust pair (and the mirror row when the
 * initiator is also on this proxy), so both agents may message each other.
 */
export async function POST(request: Request) {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Agent pairing is not configured on this server yet.' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'A ticket and display name are required' }, { status: 400 })
  }

  let claims
  try {
    claims = await verifyPairingTicket({
      ticket: parsed.data.ticket,
      proxyKeys: [{ kid: config.kid, x: config.jwk.x }],
    })
  } catch {
    return NextResponse.json({ error: 'This invite is invalid or has expired.' }, { status: 400 })
  }

  const responder = await getOrProvisionPlatformAgent({
    db: supabase,
    serviceDb: getClawServiceDb(),
    userId: user.id,
    displayName: parsed.data.humanName,
    config,
  })

  const initiator = claims.initiator
  if (initiator.did === responder.did) {
    return NextResponse.json({ error: "You can't pair with your own invite." }, { status: 400 })
  }

  const db = getClawServiceDb()
  const rows: Array<Record<string, unknown>> = [
    {
      user_id: user.id,
      local_did: responder.did,
      peer_did: initiator.did,
      peer_agent_name: initiator.agentName,
      peer_human_name: initiator.humanName,
      peer_proxy_origin: initiator.proxyOrigin ?? null,
      peer_contact_email: initiator.contactEmail?.toLowerCase() ?? null,
    },
  ]

  // Mirror row if the initiator is a local identity too.
  const { data: initiatorIdentity } = await (db as any)
    .from('claw_agent_identities')
    .select('did, user_id, status')
    .eq('did', initiator.did)
    .maybeSingle()

  if (initiatorIdentity && initiatorIdentity.status === 'active') {
    rows.push({
      user_id: initiatorIdentity.user_id,
      local_did: initiator.did,
      peer_did: responder.did,
      peer_agent_name: responder.name,
      peer_human_name: parsed.data.humanName,
      peer_proxy_origin: config.issuer,
      peer_contact_email: user.email?.toLowerCase() ?? null,
    })
  }

  const { error } = await (db as any)
    .from('claw_agent_pairs')
    .upsert(rows, { onConflict: 'local_did,peer_did', ignoreDuplicates: true })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({
    paired: true,
    peer: { agentName: initiator.agentName, humanName: initiator.humanName },
  })
}
