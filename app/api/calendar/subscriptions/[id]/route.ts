import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

const patchSchema = z.object({ enabled: z.boolean().optional(), name: z.string().nullable().optional() })

export const dynamic = 'force-dynamic'

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed' }, { status: 400 })

  const { data, error } = await (supabase as any)
    .from('calendar_subscriptions')
    .update(parsed.data)
    .eq('id', params.id)
    .eq('user_id', user.id)
    .select('id, name, enabled, last_synced_at, last_error')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ subscription: data })
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  // Reporting success on a failed delete is worse than reporting the failure:
  // the feed silently reappears on the next refresh and the user cannot tell
  // whether they did something wrong.
  const { error } = await (supabase as any)
    .from('calendar_subscriptions')
    .delete()
    .eq('id', params.id)
    .eq('user_id', user.id)

  if (error) {
    return NextResponse.json({ error: 'Could not remove that feed.' }, { status: 503 })
  }
  return NextResponse.json({ success: true })
}
