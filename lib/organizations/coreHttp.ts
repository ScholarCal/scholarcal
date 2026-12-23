import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { OrganizationError } from './core'

/** Request bodies shared by the session and public organization routes. */
export const createOrganizationSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(1000).nullish(),
}).strict()

export const updateOrganizationSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(1000).nullable().optional(),
}).strict().refine(value => value.name !== undefined || value.description !== undefined, {
  message: 'Give a name or description to change',
})

export const inviteMemberSchema = z.object({
  email: z.string().trim().email().max(320).optional(),
  user_id: z.string().uuid().optional(),
  contact: z.string().trim().min(1).max(320).optional(),
  role: z.enum(['owner', 'admin', 'member', 'viewer']).optional(),
}).strict().refine(value => [value.email, value.contact, value.user_id].filter(Boolean).length === 1, {
  message: 'Give exactly one of email, contact or user_id',
})

export const changeRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'member', 'viewer']),
}).strict()

export const attachCalendarSchema = z.object({
  calendar_id: z.string().uuid(),
}).strict()

export const uuidParam = z.string().uuid()

export function validationResponse(error: z.ZodError) {
  return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: error.flatten() }, { status: 400 })
}

export function notFoundResponse() {
  return NextResponse.json({ error: 'Organization not found', code: 'ORGANIZATION_NOT_FOUND' }, { status: 404 })
}

/** Map a thrown error to the route response; unknown errors are logged and hidden. */
export function organizationErrorResponse(error: unknown, tag: string, context: Record<string, unknown> = {}) {
  if (error instanceof OrganizationError && error.code !== 'ORGANIZATION_WRITE_FAILED') {
    return NextResponse.json({ error: error.message, code: error.code, ...(error.details ?? {}) }, { status: error.status })
  }
  console.error(`[${tag}]`, { ...context, error: error instanceof Error ? error.message : String(error) })
  return NextResponse.json({ error: 'Organization request failed', code: 'ORGANIZATION_REQUEST_FAILED' }, { status: 500 })
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null)
}

/**
 * Session routes: identify the signed-in user (cookie or bearer token; API
 * keys are not accepted here), then hand back the service-role client. The
 * organization classes check permissions before every write.
 */
export async function organizationSession(request: Request): Promise<
  | { ok: true; userId: string; db: OrganizationDbClient }
  | { ok: false; response: NextResponse }
> {
  const auth = await authenticateRequest(request)
  if (!auth) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  return { ok: true, userId: auth.user.id, db: createAdminClient() as unknown as OrganizationDbClient }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OrganizationDbClient = any
