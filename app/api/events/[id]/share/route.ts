import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { digest, EventShares, shareToken } from '@/lib/calendar/eventShare'
import type { SupabaseClient } from '@supabase/supabase-js'

type Context = { params: { id: string } }

export async function POST(request: Request, { params }: Context) {
  const auth = await authenticateRequest(request)
  if (!auth) return new Response(null, { status: 401 })
  const body = await request.json().catch(() => null)
  if (typeof body?.includeNotes !== 'boolean') return new Response(null, { status: 400 })
  const db: SupabaseClient = createAdminClient()
  const external = body.external === true
  const event = await new EventShares(db).owned(params.id, auth.user.id, external, false)
  if (!event) return Response.json({ error: 'Only the event owner can share this event.' }, { status: 403 })
  const token = shareToken()
  const { error } = await db.from('event_share_links').insert({
    token_hash: digest(token), owner_id: auth.user.id, event_id: params.id,
    external, include_notes: body.includeNotes,
  })
  if (error) return new Response(null, { status: 500 })
  return Response.json({ path: '/shared-event/' + token }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function DELETE(request: Request, { params }: Context) {
  const auth = await authenticateRequest(request)
  if (!auth) return new Response(null, { status: 401 })
  const db: SupabaseClient = createAdminClient()
  const { error } = await db.from('event_share_links').delete().eq('owner_id', auth.user.id).eq('event_id', params.id)
  return Response.json({ revoked: !error }, { status: error ? 500 : 200 })
}
