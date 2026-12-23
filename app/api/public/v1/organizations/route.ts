import { NextResponse } from 'next/server'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { OrganizationService } from '@/lib/organizations/core'
import { createOrganizationSchema, organizationErrorResponse, readJson, validationResponse } from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/**
 * GET /api/public/v1/organizations (agent:read, ORG-010) — the key owner's
 * organizations; pending invitations are flagged pending=true. The service
 * client bypasses RLS, so every query is filtered by the key's user id.
 */
export async function GET(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal
  try {
    const organizations = await new OrganizationService(db).list(userId)
    return NextResponse.json({ success: true, data: organizations })
  } catch (error) {
    return organizationErrorResponse(error, 'public.organizations.list', { userId })
  }
}

/**
 * POST /api/public/v1/organizations (agent:write) — create an organization the
 * key owner owns. Idempotent by name among organizations they own.
 */
export async function POST(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal
  const parsed = createOrganizationSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const result = await new OrganizationService(db).createOrReuse(userId, parsed.data)
    return NextResponse.json(
      { success: true, created: result.created, data: result.organization },
      { status: result.created ? 201 : 200 },
    )
  } catch (error) {
    return organizationErrorResponse(error, 'public.organizations.create', { userId })
  }
}
