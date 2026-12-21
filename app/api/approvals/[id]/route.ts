import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createApprovalDesk } from '@/lib/approvals/supabaseApprovalStores'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * DEV-034: the owner answers one request: { decision: 'approve' | 'decline' }.
 *
 * Only the owner's own signed-in session reaches this. authenticateRequest
 * rejects API keys, and no machine key is accepted here, so nothing an agent
 * holds can answer for the owner.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth || auth.authMode === 'api_key') return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  const { id } = await context.params
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Body must be JSON.' }, { status: 400 })
  try {
    const result = await createApprovalDesk(createAdminClient() as any, { notify: false }).decide(auth.user.id, id, { decision: body.decision, via: body.via }, new Date())
    if (!result.ok) return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
    return NextResponse.json({ approval: result.value }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not save your answer. Try again shortly.', code: 'APPROVALS_UNAVAILABLE' }, { status: 503 })
  }
}
