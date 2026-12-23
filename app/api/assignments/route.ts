import { sessionPrincipal } from '@/lib/organizations/assignmentsSession'
import { handleListMyAssignments, handleSetMyAssignmentStatus } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

/** GET /api/assignments — assigned to me (open + upcoming first). */
export async function GET(request: Request) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleListMyAssignments(auth.principal, request)
}

/** PATCH /api/assignments {id, status: in_progress|done|declined} — my own assignment. */
export async function PATCH(request: Request) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleSetMyAssignmentStatus(auth.principal, request)
}
