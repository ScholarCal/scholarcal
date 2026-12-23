import { NextResponse } from 'next/server'
import { OrganizationMembers } from '@/lib/organizations/members'
import {
  changeRoleSchema,
  notFoundResponse,
  organizationErrorResponse,
  organizationSession,
  readJson,
  uuidParam,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string; userId: string }> }

/** PATCH /api/organizations/{id}/members/{userId} — change a role (owners and admins). */
export async function PATCH(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id, userId } = await params
  if (!uuidParam.safeParse(id).success || !uuidParam.safeParse(userId).success) return notFoundResponse()
  const parsed = changeRoleSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const member = await new OrganizationMembers(session.db).changeRole(session.userId, id, userId, parsed.data.role)
    return NextResponse.json({ member: { user_id: member.user_id, role: member.role, pending: !member.accepted_at } })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.role', { userId: session.userId, organizationId: id })
  }
}

/**
 * DELETE /api/organizations/{id}/members/{userId} — remove a member or cancel
 * an invitation (owners and admins); your own id means leave.
 */
export async function DELETE(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id, userId } = await params
  if (!uuidParam.safeParse(id).success || !uuidParam.safeParse(userId).success) return notFoundResponse()
  try {
    await new OrganizationMembers(session.db).remove(session.userId, id, userId)
    return NextResponse.json({ success: true })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.remove', { userId: session.userId, organizationId: id })
  }
}
