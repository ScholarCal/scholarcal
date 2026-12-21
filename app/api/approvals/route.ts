import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createApprovalDesk } from '@/lib/approvals/supabaseApprovalStores'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/** DEV-037: the requests waiting for the signed-in owner (the copy that stays in the app). */
export async function GET(request: Request) {
  // The owner's own session only. API keys are rejected by authenticateRequest.
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  try {
    const approvals = await createApprovalDesk(createAdminClient() as any, { notify: false }).pending(auth.user.id, new Date())
    return NextResponse.json({ approvals }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: 'Could not load approvals. Try again shortly.', code: 'APPROVALS_UNAVAILABLE' }, { status: 503 })
  }
}
