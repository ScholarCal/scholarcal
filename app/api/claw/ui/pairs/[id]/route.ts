import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const schema = z.object({ contactEmail: z.string().email() })

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'A valid contact email is required' }, { status: 400 })
  const { id } = await params
  const { data, error } = await (supabase as any)
    .from('claw_agent_pairs')
    .update({ peer_contact_email: parsed.data.contactEmail.toLowerCase() })
    .eq('id', id)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .select('id, peer_contact_email')
    .single()
  if (error || !data) return NextResponse.json({ error: error?.message ?? 'Pair not found' }, { status: 404 })
  return NextResponse.json({ pair: data })
}
