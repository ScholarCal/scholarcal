import { sessionPrincipal } from '@/lib/organizations/assignmentsSession'
import { handleAssignEvent, handleDeleteAssignment, handleListEventAssignments } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

/** GET /api/events/:id/assignments[?options=1] — assignments + work item (ORG-004/005). */
export async function GET(request: Request, { params }: Params) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleListEventAssignments(auth.principal, request, (await params).id)
}

/** POST /api/events/:id/assignments — assign an organization member (ORG-004). */
export async function POST(request: Request, { params }: Params) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleAssignEvent(auth.principal, request, (await params).id)
}

/** DELETE /api/events/:id/assignments?assignment_id=<uuid> */
export async function DELETE(request: Request, { params }: Params) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleDeleteAssignment(auth.principal, request, (await params).id)
}
