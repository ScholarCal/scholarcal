import { sessionPrincipal } from '@/lib/organizations/assignmentsSession'
import { handleGetWork, handleSetWork } from '@/lib/organizations/assignmentsHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

/** GET /api/events/:id/work — the event's work item (ORG-005). */
export async function GET(request: Request, { params }: Params) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleGetWork(auth.principal, (await params).id)
}

/** POST /api/events/:id/work — set status, summary, links (ORG-005). */
export async function POST(request: Request, { params }: Params) {
  const auth = await sessionPrincipal(request)
  if (!auth.ok) return auth.response
  return handleSetWork(auth.principal, request, (await params).id)
}
