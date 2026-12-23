import { NextResponse } from 'next/server'
import { OrganizationCalendars } from '@/lib/organizations/calendars'
import {
  attachCalendarSchema,
  notFoundResponse,
  organizationErrorResponse,
  organizationSession,
  readJson,
  uuidParam,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

/** GET /api/organizations/{id}/calendars — the organization's calendars (accepted members). */
export async function GET(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  try {
    const calendars = await new OrganizationCalendars(session.db).listForMember(session.userId, id)
    return NextResponse.json({ calendars })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.calendars.list', { userId: session.userId, organizationId: id })
  }
}

/**
 * POST /api/organizations/{id}/calendars — attach a shared calendar the caller
 * owns (owners and admins). Every accepted member becomes an editor (ORG-003).
 */
export async function POST(request: Request, { params }: Params) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  const parsed = attachCalendarSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const calendar = await new OrganizationCalendars(session.db).attach(session.userId, id, parsed.data.calendar_id)
    return NextResponse.json({ calendar })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.calendars.attach', { userId: session.userId, organizationId: id })
  }
}
