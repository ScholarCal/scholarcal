import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { canUseDesktopCompanion } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import {
  createRecordingRequest,
  isAgentCompanionRecordingEnabled,
} from '@/lib/companion/recordingRequests'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  title: z.string().trim().min(1).max(120),
  calendar_event_id: z.string().uuid().optional(),
  participants: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  requester: z.string().trim().min(1).max(40).optional(),
}).strict()

/**
 * CMP-REC-001: a paired agent (scoped API key) asks the owner's ScholarCal
 * companion to record. The agent never records, and nothing starts until the
 * owner clicks Start in the companion's consent dialog.
 */
export async function POST(request: Request) {
  if (!isAgentCompanionRecordingEnabled()) {
    return NextResponse.json({ error: 'Agent recording requests are not enabled yet.', code: 'FEATURE_DISABLED' }, { status: 503 })
  }
  const db = createAdminClient()
  const auth = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!auth) return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  let parsed
  try {
    parsed = bodySchema.safeParse(await request.json())
  } catch {
    return NextResponse.json({ error: 'Body must be JSON', code: 'INVALID_REQUEST' }, { status: 400 })
  }
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid recording request', code: 'INVALID_REQUEST', issues: parsed.error.issues.map((issue) => issue.path.join('.')) }, { status: 400 })
  }

  let companionAllowed: boolean
  try {
    companionAllowed = canUseDesktopCompanion(await resolveFreshBillingTier(auth.userId))
  } catch {
    return NextResponse.json({ error: 'Could not confirm your plan. Try again shortly.', code: 'BILLING_LOOKUP_FAILED' }, { status: 503 })
  }

  const result = await createRecordingRequest({
    db,
    userId: auth.userId,
    request: {
      title: parsed.data.title,
      calendarEventId: parsed.data.calendar_event_id ?? null,
      participants: parsed.data.participants,
      requester: parsed.data.requester,
    },
    companionAllowed,
    origin: new URL(request.url).origin,
    now: new Date(),
  })
  return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } })
}
