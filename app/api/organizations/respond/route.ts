import { NextResponse } from 'next/server'
import { z } from 'zod'
import { Invitations } from '@/lib/organizations/invitations'
import { organizationErrorResponse, organizationSession, readJson, validationResponse } from '@/lib/organizations/coreHttp'

const schema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(['preview', 'accept', 'decline']) }).strict()

export async function POST(request: Request) {
  const session = await organizationSession(request)
  if (!session.ok) return session.response
  const body = schema.safeParse(await readJson(request))
  if (!body.success) return validationResponse(body.error)
  try {
    const { token, action } = body.data
    return NextResponse.json(await new Invitations(session.db).respond(session.userId, action, { token }))
  } catch (error) {
    return organizationErrorResponse(error, 'organizations.respond')
  }
}
