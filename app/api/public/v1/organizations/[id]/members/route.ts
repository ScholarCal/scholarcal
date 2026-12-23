import { NextResponse } from 'next/server'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { OrganizationMembers } from '@/lib/organizations/members'
import {
  inviteMemberSchema,
  notFoundResponse,
  organizationErrorResponse,
  readJson,
  uuidParam,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/** Invite by email, saved contact or user id. Required mail is delivered directly. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  const parsed = inviteMemberSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const result = await new OrganizationMembers(db).invite(userId, id, parsed.data)
    return NextResponse.json({ success: true, ...result }, { status: result.created ? 201 : 200 })
  } catch (error) {
    return organizationErrorResponse(error, 'public.organizations.invite', { userId, organizationId: id })
  }
}
