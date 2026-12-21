import { NextResponse } from 'next/server'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { createAdminClient } from '@/lib/supabase/admin'
import { creditsLive, creditSnapshot, CreditError } from '@/lib/credits/live'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await validateApiKeyFromHeader(createAdminClient(), request.headers.get('authorization') ?? '')
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!creditsLive(auth.userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!requireScope(auth.scopes, 'agent:read')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  try {
    return NextResponse.json(await creditSnapshot(auth.userId, auth.keyId), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    throw error
  }
}
