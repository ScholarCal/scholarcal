import type { SupabaseClient } from '@supabase/supabase-js'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { providerAttendees, type Participant } from '@/lib/calendar/participants'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const auth = await authenticateRequest(request)
  if (!auth) return new Response(null, { status: 401 })
  const { id } = params
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return new Response(null, { status: 400 })
  const db: SupabaseClient = auth.supabase
  const user = auth.user.id
  const participants: Participant[] = []
  const unavailable = () => Response.json({ error: 'Unable to load participants' }, { status: 500 })

  const owner = await db.from('user_events').select('id,status').eq('id', id).eq('user_id', user).maybeSingle()
  if (owner.error) return unavailable()
  const externalIds = [id]
  if (owner.data) {
    const [sent, received, links] = await Promise.all([
      db.from('calendar_event_invitations').select('recipient_name,recipient_email,contact_connection_id,status')
        .eq('sender_event_id', id).eq('sender_user_id', user).order('created_at', { ascending: false }),
      db.from('calendar_event_participants')
        .select('calendar_event_invitations(sender_name,sender_email,contact_connection_id,status)')
        .eq('recipient_event_id', id).eq('recipient_user_id', user),
      db.from('event_links').select('external_event_id').eq('user_event_id', id).in('link_type', ['source','mirror']),
    ])
    if (sent.error || received.error || links.error) return unavailable()
    for (const invite of sent.data ?? []) {
      if (invite.status === 'cancelled' || participants.some(p => p.connectionId === invite.contact_connection_id)) continue
      participants.push({
        source: 'ScholarCal', name: invite.recipient_name, email: invite.recipient_email,
        status: invite.status, connectionId: invite.contact_connection_id,
      })
    }
    for (const row of received.data ?? []) {
      const relation = row.calendar_event_invitations
      const invite = Array.isArray(relation) ? relation[0] : relation
      if (invite && invite.status !== 'cancelled') participants.push({
        source: 'ScholarCal', name: invite.sender_name, email: invite.sender_email,
        status: invite.status, connectionId: invite.contact_connection_id,
      })
    }
    externalIds.push(...(links.data ?? []).map(link => link.external_event_id))
  }

  const mirrors = await db.from('external_events').select('provider,source_metadata')
    .eq('user_id', user).eq('is_stale', false).in('id', externalIds).in('provider', ['google','microsoft'])
  if (mirrors.error) return unavailable()
  for (const row of mirrors.data ?? []) {
    const source = row.provider === 'google' ? 'Google' : 'Outlook'
    for (const peer of providerAttendees(row.source_metadata?.attendees)) {
      if (!participants.some(p => p.source === source && p.email === peer.email)) participants.push({ source, ...peer })
    }
  }
  return Response.json({
    participants,
    canInvite: Boolean(owner.data && !['canceled','cancelled'].includes(owner.data.status)),
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}
