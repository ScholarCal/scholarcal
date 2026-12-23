import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import type { HandlerPrincipal } from './assignmentsHttp'

/**
 * Session (signed-in web/iOS) principal for the assignment routes. API keys
 * are not accepted here; agents use /api/public/v1. The user is verified with
 * the session client, then the service-role client does the work so writes to
 * other members' rows (notifications, assignments) do not depend on RLS. Every
 * query in the service filters by this user id.
 */
export async function sessionPrincipal(request: Request): Promise<
  { ok: true; principal: HandlerPrincipal } | { ok: false; response: NextResponse }
> {
  const auth = await authenticateRequest(request)
  if (!auth?.user?.id) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 }) }
  }
  return { ok: true, principal: { db: createAdminClient(), userId: auth.user.id } }
}
