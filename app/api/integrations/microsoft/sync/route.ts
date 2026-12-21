/**
 * POST /api/integrations/microsoft/sync
 *
 * Triggers a Microsoft Calendar sync for the authenticated user.
 * Mirrors the Google sync route pattern exactly.
 *
 * Auth: Supabase session (user-facing) OR service role key (server-to-server).
 * Response: SyncResult — 200 success, 207 partial, 500 failed.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { runMicrosoftSync } from '@/lib/integrations/microsoftSyncWorker'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  // Server-to-server path (service role key in Authorization header)
  const authHeader = request.headers.get('Authorization')
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  let userId: string
  let supabase: Parameters<typeof runMicrosoftSync>[0]

  if (serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`) {
    supabase = await createClient()
    let body: unknown
    try { body = await request.json() } catch {
      return NextResponse.json({ error: 'userId required for server-to-server sync' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || typeof (body as { userId?: unknown }).userId !== 'string') {
      return NextResponse.json({ error: 'userId required for server-to-server sync' }, { status: 400 })
    }
    userId = (body as { userId: string }).userId
  } else {
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    supabase = auth.supabase
    userId = auth.user.id
  }

  try {
    const result = await runMicrosoftSync(supabase, userId)

    if (result.status === 'success') return NextResponse.json(result, { status: 200 })
    if (result.status === 'partial') return NextResponse.json(result, { status: 207 })
    return NextResponse.json(result, { status: 500 })
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: 'Unexpected Microsoft sync failure', detail }, { status: 500 })
  }
}
