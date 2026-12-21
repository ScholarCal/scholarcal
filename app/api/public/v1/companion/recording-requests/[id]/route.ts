import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { getRecordingRequest, isAgentCompanionRecordingEnabled } from '@/lib/companion/recordingRequests'

export const dynamic = 'force-dynamic'

/** CMP-REC-004: status only — never a meeting id, transcript or summary. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAgentCompanionRecordingEnabled()) {
    return NextResponse.json({ error: 'Agent recording requests are not enabled yet.', code: 'FEATURE_DISABLED' }, { status: 503 })
  }
  const db = createAdminClient()
  const auth = await validateApiKeyFromHeader(db, request.headers.get('authorization') ?? '')
  if (!auth) return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'No such recording request.', code: 'REQUEST_NOT_FOUND' }, { status: 404 })
  }
  const result = await getRecordingRequest(db, auth.userId, id, new Date())
  return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } })
}
