import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { decideRecordingRequest, isAgentCompanionRecordingEnabled } from '@/lib/companion/recordingRequests'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ decision: z.enum(['started', 'declined', 'failed']) }).strict()

/**
 * CMP-REC-003: the owner's companion reports their answer to an agent's
 * recording request. Session auth only (no API keys), so an agent cannot
 * answer its own request.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAgentCompanionRecordingEnabled()) {
    return NextResponse.json({ error: 'Agent recording requests are not enabled yet.', code: 'FEATURE_DISABLED' }, { status: 503 })
  }
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'No such recording request.', code: 'REQUEST_NOT_FOUND' }, { status: 404 })
  }
  let parsed
  try {
    parsed = bodySchema.safeParse(await request.json())
  } catch {
    return NextResponse.json({ error: 'Body must be JSON', code: 'INVALID_REQUEST' }, { status: 400 })
  }
  if (!parsed.success) return NextResponse.json({ error: 'Invalid decision', code: 'INVALID_REQUEST' }, { status: 400 })

  const result = await decideRecordingRequest(createAdminClient(), auth.user.id, id, parsed.data.decision, new Date())
  return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } })
}
