import { NextResponse } from 'next/server'
import { OrganizationMembers } from '@/lib/organizations/members'
import { notFoundResponse, organizationErrorResponse, organizationSession, uuidParam } from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/** POST /api/organizations/{id}/accept — accept my invitation; sync my calendar permissions. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  try {
    const member = await new OrganizationMembers(session.db).accept(session.userId, id)
    return NextResponse.json({ member: { user_id: member.user_id, role: member.role, pending: false } })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.accept', { userId: session.userId, organizationId: id })
  }
}
