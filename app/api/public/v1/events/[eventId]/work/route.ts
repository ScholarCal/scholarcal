import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { handleGetWork, handleSetWork } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ eventId: string }> }

/** GET /api/public/v1/events/{eventId}/work (agent:read) */
export async function GET(request: Request, { params }: Params) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  return handleGetWork(auth.principal, (await params).eventId)
}

/** POST /api/public/v1/events/{eventId}/work (agent:write) — `done` readies waiting reviews and notifies reviewers. */
export async function POST(request: Request, { params }: Params) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  return handleSetWork(auth.principal, request, (await params).eventId)
}
