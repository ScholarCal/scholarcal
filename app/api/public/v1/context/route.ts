import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { PersonalPlanningContextService } from '@/lib/planning/personalContext'

export const dynamic = 'force-dynamic'

const querySchema = z.object({
  start: z.string().datetime().optional(),
  end: z.string().datetime().optional(),
  query: z.string().trim().max(500).optional(),
  // Local hours bounding free_windows for this request. Default: the owner's
  // saved working hours (user_settings), else 9-21. day_end may exceed 24 to
  // run past midnight (25 = 1am next day).
  day_start: z.coerce.number().int().min(0).max(23).optional(),
  day_end: z.coerce.number().int().min(1).max(30).optional(),
}).superRefine((value, context) => {
  if ((value.day_start === undefined) !== (value.day_end === undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['day_end'], message: 'day_start and day_end must be passed together' })
  } else if (value.day_start !== undefined && value.day_end !== undefined
    && (value.day_end <= value.day_start || value.day_end - value.day_start > 24)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['day_end'], message: 'day_end must be after day_start and at most 24 hours later' })
  }
})

export async function GET(request: Request) {
  const db = createAdminClient()
  const auth = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const url = new URL(request.url)
  const parsed = querySchema.safeParse({
    start: url.searchParams.get('start') ?? undefined,
    end: url.searchParams.get('end') ?? undefined,
    query: url.searchParams.get('query') ?? undefined,
    day_start: url.searchParams.get('day_start') ?? undefined,
    day_end: url.searchParams.get('day_end') ?? undefined,
  })
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid parameters', details: parsed.error.flatten() }, { status: 400 })
  }

  const now = new Date()
  const start = parsed.data.start ? new Date(parsed.data.start) : now
  const end = parsed.data.end ? new Date(parsed.data.end) : new Date(now.getTime() + 8 * 86_400_000)
  if (end <= start || end.getTime() - start.getTime() > 31 * 86_400_000) {
    return NextResponse.json({ error: 'Context range must be positive and no longer than 31 days' }, { status: 400 })
  }

  try {
    const context = await new PersonalPlanningContextService(db).load(auth.userId, {
      start,
      end,
      query: parsed.data.query,
      now,
      ...(parsed.data.day_start !== undefined ? { dayStartHour: parsed.data.day_start, dayEndHour: parsed.data.day_end } : {}),
    })
    return NextResponse.json({ success: true, data: context })
  } catch (error) {
    console.error('[public.context]', {
      userId: auth.userId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({
      error: 'Planning context could not be loaded',
      code: 'PLANNING_CONTEXT_UNAVAILABLE',
    }, { status: 500 })
  }
}

