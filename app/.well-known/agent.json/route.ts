import { NextResponse } from 'next/server'
import { buildAgentCard } from '@/lib/a2a/agentCard'

export const dynamic = 'force-dynamic'

/**
 * A2A Agent Card discovery (github.com/a2aproject/A2A). Remote agents fetch
 * this to learn ScholarCal's skills, endpoint, and auth scheme.
 */
export async function GET(request: Request) {
  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
  return NextResponse.json(buildAgentCard(origin))
}
