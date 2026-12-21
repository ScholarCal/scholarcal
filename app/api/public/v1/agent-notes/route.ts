import { NextResponse } from 'next/server'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:read')
  if (!auth.ok) return auth.response
  const offset = Number(new URL(request.url).searchParams.get('offset') ?? 0)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483600)
    return NextResponse.json({ error: 'Invalid offset' }, { status: 400 })
  const { db, userId } = auth.principal
  const { data, error } = await db.from('notes').select('id,plain_text,created_at,updated_at')
    .eq('user_id', userId).contains('source_metadata', { kind: 'agent_note' })
    .is('deleted_at', null).is('archived_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 25)
  if (error) return NextResponse.json({ error: 'Could not load notes' }, { status: 503 })
  return NextResponse.json({ notes: data.slice(0, 25), next_offset: data.length > 25 ? offset + 25 : null },
    { headers: { 'Cache-Control': 'private, no-store' } })
}
