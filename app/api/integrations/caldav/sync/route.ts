import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { runCalDavSync } from '@/lib/integrations/caldavSyncWorker'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  try {
    const result = await runCalDavSync(supabase, user.id)
    if (result.status === 'success') return NextResponse.json(result, { status: 200 })
    if (result.status === 'partial') return NextResponse.json(result, { status: 207 })
    return NextResponse.json(result, { status: 500 })
  } catch (error) {
    return NextResponse.json({
      error: 'Unexpected CalDAV sync failure',
      detail: error instanceof Error ? error.message : 'Unknown error',
    }, { status: 500 })
  }
}

