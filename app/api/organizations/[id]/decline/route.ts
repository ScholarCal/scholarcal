import { NextResponse } from 'next/server'
import { OrganizationMembers } from '@/lib/organizations/members'
import { notFoundResponse, organizationErrorResponse, organizationSession, uuidParam } from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/** POST /api/organizations/{id}/decline — decline my pending invitation. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  try {
    await new OrganizationMembers(session.db).decline(session.userId, id)
    return NextResponse.json({ success: true })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.decline', { userId: session.userId, organizationId: id })
  }
}
