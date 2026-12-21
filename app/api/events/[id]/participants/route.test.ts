import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { GET } from './route'
import { fixedInvitation, providerAttendees } from '@/lib/calendar/participants'

const auth = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
const id = '11111111-1111-4111-8111-111111111111'
const read = () => GET(new Request('http://localhost'), { params: { id } })

it('requires sign-in', async () => {
  auth.mockResolvedValue(null)
  expect((await read()).status).toBe(401)
})

it('loads only the viewer’s invitation peers and linked provider attendees', async () => {
  const tables: Record<string, Record<string, unknown>[]> = {
    user_events: [{ id, user_id: 'me' }],
    calendar_event_invitations: ['pending','accepted','declined'].map((status,i) => ({
      sender_user_id:'me', sender_event_id:id, recipient_name:'Guest', recipient_email:i+'@example.org',
      contact_connection_id:String(i), status, response_token:'private',
    })),
    calendar_event_participants: [{ recipient_user_id:'me', recipient_event_id:id,
      calendar_event_invitations:{ sender_name:'Host', sender_email:'h@example.org', status:'accepted' } }],
    event_links: [{ user_event_id:id, external_event_id:'linked', link_type:'mirror' }],
    external_events: ['me','other'].map(user_id => ({
      id:'linked', user_id, is_stale:false, provider:'microsoft',
      source_metadata:{ attendees:[{ email:user_id+'@example.org', status:'tentative', private:'private' }] },
    })),
  }
  tables.calendar_event_invitations.push({sender_event_id:id, sender_user_id:'other', recipient_email:'private'})
  const from = (table:string) => {
    let data = tables[table]
    const query = {
      select: () => query, order: () => query,
      eq: (k:string,v:unknown) => { data=data.filter(r=>r[k]===v); return query },
      in: (k:string,vs:unknown[]) => { data=data.filter(r=>vs.includes(r[k])); return query },
      maybeSingle: () => ({data:data[0]}),
      get data(){ return data },
    }
    return query
  }
  auth.mockResolvedValue({user:{id:'me'},supabase:{from}})
  const body = await (await read()).json()
  expect(body.canInvite).toBe(true)
  expect(body.participants.map((p:{status:string})=>p.status)).toEqual(['pending','accepted','declined','accepted','tentative'])
  expect(body.participants[3].name).toBe('Host')
  expect(JSON.stringify(body)).not.toMatch(/private|other@/)
})

it('distinguishes an absent RSVP from a pending response and ignores invalid addresses', () => {
  expect(providerAttendees([{email:'a@example.org'}, {email:'b@example.org',responseStatus:'needsAction'},
    { emailAddress:{address:'c@example.org'},status:{response:'declined'} }, {}]))
    .toEqual([{email:'a@example.org',status:null},{email:'b@example.org',status:'pending'},{email:'c@example.org',status:'declined'}])
})

it('invites a selected contact once through fixed invitations and renders both editors', () => {
  expect(fixedInvitation(id,'c','UTC')).toEqual({
    sender_event_id:id,connection_id:'c',kind:'fixed',timezone:'UTC',idempotency_key:'mobile-event-editor:'+id+':c',
  })
  for (const f of ['mobile/src/components/EventEditor','src/components/EventDetailsDialog','src/components/calendar/NewEventModal']) {
    expect(readFileSync(f+'.tsx','utf8')).toContain('<EventParticipants')
  }
  expect(readFileSync('lib/calendar/EventParticipants.tsx','utf8')).toContain('/api/calendar-invitations')
})
