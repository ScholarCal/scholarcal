import { NextResponse } from 'next/server'
import { getRegistryConfig } from '@/lib/claw/registryKeys'

export const dynamic = 'force-dynamic'

/** Registry key discovery (Clawdentity §Registry Key Discovery). */
export async function GET() {
  let config
  try {
    config = getRegistryConfig()
  } catch {
    return NextResponse.json({ error: 'Registry not configured' }, { status: 503 })
  }

  return NextResponse.json({
    keys: [
      {
        kid: config.kid,
        x: config.jwk.x,
        status: 'active',
        createdAt: '2026-07-11T00:00:00Z',
      },
    ],
  })
}
