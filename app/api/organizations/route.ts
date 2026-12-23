import { NextResponse } from 'next/server'
import { OrganizationService } from '@/lib/organizations/core'
import {
  createOrganizationSchema,
  organizationErrorResponse,
  organizationSession,
  readJson,
  validationResponse,
} from '@/lib/organizations/coreHttp'

export const dynamic = 'force-dynamic'

/** GET /api/organizations — my organizations, with pending invitations flagged (ORG-002). */
export async function GET(request: Request) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  try {
    const organizations = await new OrganizationService(session.db).list(session.userId)
    return NextResponse.json({ organizations })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.list', { userId: session.userId })
  }
}

/** POST /api/organizations — create one; the caller becomes its owner. */
export async function POST(request: Request) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const parsed = createOrganizationSchema.safeParse(await readJson(request))
  if (!parsed.success) return validationResponse(parsed.error)
  try {
    const organization = await new OrganizationService(session.db).create(session.userId, parsed.data)
    return NextResponse.json({ organization }, { status: 201 })
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.create', { userId: session.userId })
  }
}
