import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Invitations } from '@/lib/organizations/invitations'
import { notFoundResponse, organizationErrorResponse, organizationSession, readJson, uuidParam, validationResponse } from '@/lib/organizations/coreHttp'

const schema = z.object({ invitation_id: uuidParam, action: z.enum(['resend', 'revoke']) }).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const { id } = await params
  if (!uuidParam.safeParse(id).success) return notFoundResponse()
  const body = schema.safeParse(await readJson(request))
  if (!body.success) return validationResponse(body.error)
  try {
    return NextResponse.json(await new Invitations(session.db).manage(session.userId, id, body.data.invitation_id, body.data.action))
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.manageInvitation')
  }
}
