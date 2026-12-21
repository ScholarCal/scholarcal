import type { SupabaseClient } from '@supabase/supabase-js'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { copyId, EventShares } from '@/lib/calendar/eventShare'

export async function POST(request: Request, { params }: { params: { token: string } }) {
  const auth = await authenticateRequest(request)
  if (!auth) return new Response(null, { status: 401 })
  const shares = new EventShares(createAdminClient())
  const shared = await shares.resolve(params.token)
  if (!shared) return new Response(null, { status: 404 })
  const user_id = auth.user.id
  if (!await shares.connected(shared.owner, user_id)) return new Response(null, { status: 403 })

  // Personal snapshot only. Never copy attendees, provider writes or invitations.
  const id = copyId(shared.event.id, user_id)
  const db: SupabaseClient = auth.supabase
  const { error } = await db.from('user_events').insert({
    ...shared.event, id, user_id, status: 'confirmed',
  })
  if (error && error.code !== '23505') return new Response(null, { status: 500 })
  return Response.json({ added: true })
}
