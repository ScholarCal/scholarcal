import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { runCanvasSync } from '@/lib/integrations/syncWorker'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  let supabase: Parameters<typeof runCanvasSync>[0]

  // Server-to-server path: only trusted callers with the service role key can set userId directly.
  // This enables Supabase Edge Functions fan-out without requiring an end-user session cookie.
  const authHeader = request.headers.get('Authorization')
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  let userId: string

  if (serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`) {
    supabase = await createClient()
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { error: 'userId required for server-to-server sync' },
        { status: 400 }
      )
    }

    if (
      !body ||
      typeof body !== 'object' ||
      !('userId' in body) ||
      typeof (body as { userId?: unknown }).userId !== 'string'
    ) {
      return NextResponse.json(
        { error: 'userId required for server-to-server sync' },
        { status: 400 }
      )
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
    const result = await runCanvasSync(supabase, userId)

    if (result.status === 'success') {
      return NextResponse.json(result, { status: 200 })
    }
    if (result.status === 'partial') {
      return NextResponse.json(result, { status: 207 })
    }

    return NextResponse.json(result, { status: 500 })
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Unexpected sync failure', detail },
      { status: 500 }
    )
  }
}
