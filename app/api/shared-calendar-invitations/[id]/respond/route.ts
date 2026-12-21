import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const parsed = z.object({ decision: z.enum(['accept', 'decline']) }).safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return NextResponse.json({ error: 'Invalid invitation response' }, { status: 400 })
  const { data, error } = await (auth.supabase as any).rpc('respond_shared_calendar_inbox', { p_invitation_id: id, p_decision: parsed.data.decision })
  if (error) return NextResponse.json({ error: error.message }, { status: error.code === 'P0002' ? 404 : error.code === '23505' ? 409 : 500 })
  return NextResponse.json(data)
}
