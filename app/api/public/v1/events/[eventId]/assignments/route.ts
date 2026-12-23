import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { handleAssignEvent, handleDeleteAssignment, handleListEventAssignments } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ eventId: string }> }

/** GET /api/public/v1/events/{eventId}/assignments (agent:read) */
export async function GET(request: Request, { params }: Params) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  return handleListEventAssignments(auth.principal, request, (await params).eventId)
}

/** POST /api/public/v1/events/{eventId}/assignments (agent:write) — notifies the assignee in-app and by push, never by email. */
export async function POST(request: Request, { params }: Params) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  return handleAssignEvent(auth.principal, request, (await params).eventId)
}

/** DELETE /api/public/v1/events/{eventId}/assignments?assignment_id=<uuid> (agent:write) */
export async function DELETE(request: Request, { params }: Params) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  return handleDeleteAssignment(auth.principal, request, (await params).eventId)
}
