import { NextResponse } from 'next/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'
import { getClawServiceDb } from '@/lib/claw/serverDb'
import { buildCrlJwt } from '@/lib/claw/crl'

export const dynamic = 'force-dynamic'

/** Signed Certificate Revocation List (Clawdentity §Revocation). */
export async function GET() {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Registry not configured' }, { status: 503 })
  }

  const db = getClawServiceDb()
  const { data: revocations, error } = await (db as any)
    .from('claw_revocations')
    .select('jti, agent_did, reason, revoked_at')

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const crl = await buildCrlJwt({
    registryJwk: config.jwk,
    kid: config.kid,
    issuer: config.issuer,
    revocations: (revocations ?? []).map(
      (row: { jti: string; agent_did: string; reason: string | null; revoked_at: string }) => ({
        jti: row.jti,
        agentDid: row.agent_did,
        ...(row.reason ? { reason: row.reason } : {}),
        revokedAt: Math.floor(new Date(row.revoked_at).getTime() / 1000),
      }),
    ),
  })

  return NextResponse.json({ crl })
}
