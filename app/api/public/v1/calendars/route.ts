import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { AgentCalendarDirectory, AgentCalendarError } from '@/lib/calendars/agentCalendars'

export const dynamic = 'force-dynamic'

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
  description: z.string().max(500).optional(),
  calendar_type: z.enum(['personal', 'collaborative', 'work']).optional(),
})

/** GET /api/public/v1/calendars — Personal plus every shared calendar the owner can see (agent:read). */
export async function GET(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal

  try {
    const calendars = await new AgentCalendarDirectory(db).list(userId)
    return NextResponse.json({ success: true, data: calendars })
  } catch (error) {
    console.error('[public.calendars.list]', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Calendars could not be loaded', code: 'CALENDAR_LIST_FAILED' }, { status: 500 })
  }
}

/**
 * POST /api/public/v1/calendars — create a ScholarCal calendar owned by the key's
 * user (agent:write). Idempotent by name: an existing owned calendar with the
 * same name is returned with 200 and created=false instead of a duplicate.
 */
export async function POST(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response
  const { db, userId } = auth.principal

  const parsed = createSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const result = await new AgentCalendarDirectory(db).create(userId, parsed.data)
    return NextResponse.json(
      { success: true, created: result.created, data: result.calendar },
      { status: result.created ? 201 : 200 },
    )
  } catch (error) {
    console.error('[public.calendars.create]', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    })
    const code = error instanceof AgentCalendarError ? error.code : 'CALENDAR_CREATE_FAILED'
    return NextResponse.json({ error: 'Calendar could not be created', code }, { status: 500 })
  }
}
