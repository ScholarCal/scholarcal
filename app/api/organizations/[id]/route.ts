import { NextResponse } from 'next/server'
import { OrganizationService } from '@/lib/organizations/core'
import {
  notFoundResponse,
  organizationErrorResponse,
  organizationSession,
  readJson,
  updateOrganizationSchema,
  uuidParam,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

/** GET /api/organizations/{id} — the organization, its members and calendars. */
export async function GET(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  try {
    const detail = await new OrganizationService(session.db).get(session.userId, id)
    return NextResponse.json(detail)
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.get', { userId: session.userId, organizationId: id })
  }
}

/** PATCH /api/organizations/{id} — rename or describe (owners and admins). */
export async function PATCH(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  const parsed = updateOrganizationSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const organization = await new OrganizationService(session.db).update(session.userId, id, parsed.data)
    return NextResponse.json({ organization })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.update', { userId: session.userId, organizationId: id })
  }
}

/** DELETE /api/organizations/{id} — owners only. */
export async function DELETE(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  try {
    await new OrganizationService(session.db).delete(session.userId, id)
    return NextResponse.json({ success: true })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.delete', { userId: session.userId, organizationId: id })
  }
}
