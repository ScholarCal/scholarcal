import { NextResponse } from 'next/server'
import { OrganizationMembers } from '@/lib/organizations/members'
import {
  inviteMemberSchema,
  notFoundResponse,
  organizationErrorResponse,
  organizationSession,
  readJson,
  uuidParam,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/** Invite by email, saved contact or user id. Required mail is delivered directly. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  const parsed = inviteMemberSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const result = await new OrganizationMembers(session.db).invite(session.userId, id, parsed.data)
    return NextResponse.json(result, { status: result.created ? 201 : 200 })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.invite', { userId: session.userId, organizationId: id })
  }
}
