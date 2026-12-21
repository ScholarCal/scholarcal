import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { getOrProvisionPlatformAgent } from '@/lib/claw/platformAgent'
import { issuePairingTicket } from '@/lib/claw/pairing'

export const dynamic = 'force-dynamic'

const schema = z.object({ humanName: z.string().trim().min(1).max(64) })

/**
 * POST /api/claw/ui/pair/start — session-authed pairing invite. Issues a
 * short-lived ticket the user shares out-of-band; the recipient redeems it
 * via /pair/confirm to establish bilateral trust.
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
    return NextResponse.json({ error: 'A display name is required' }, { status: 400 })
  }

  const agent = await getOrProvisionPlatformAgent({
    db: supabase,
    serviceDb: getClawServiceDb(),
    userId: user.id,
    displayName: parsed.data.humanName,
    config,
  })

  const { ticket, expiresAt } = await issuePairingTicket({
    proxyJwk: config.jwk,
    kid: config.kid,
    issuer: config.issuer,
    initiator: {
      did: agent.did,
      agentName: agent.name,
      humanName: parsed.data.humanName,
      proxyOrigin: config.issuer,
      contactEmail: user.email?.toLowerCase(),
    },
  })

  return NextResponse.json({ ticket, expiresAt })
}
