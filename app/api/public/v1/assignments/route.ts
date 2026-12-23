import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { handleListMyAssignments, handleSetMyAssignmentStatus } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

/** GET /api/public/v1/assignments (agent:read) — assignments for the key's owner. */
export async function GET(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  return handleListMyAssignments(auth.principal, request)
}

/** PATCH /api/public/v1/assignments (agent:write) — set the owner's own assignment status. */
export async function PATCH(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  return handleSetMyAssignmentStatus(auth.principal, request)
}
