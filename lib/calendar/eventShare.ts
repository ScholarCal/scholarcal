import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeConferenceHref } from '../../src/types/event'

export const shareToken = () => randomBytes(32).toString('hex')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

// A retry, even through a second link, must not duplicate a recipient's event.
export function copyId(event: string, recipient: string) {
  const hash = digest(`event-share:${event}:${recipient}`)
  return [hash.slice(0,8), hash.slice(8,12), '8'+hash.slice(13,16), 'a'+hash.slice(17,20), hash.slice(20,32)].join('-')
}

type EventFields = {
  id: string
  title: string
  location: string | null
  description: string | null
  all_day: boolean
  start_time: string
  end_time: string
  conference_link?: string | null
  source_metadata?: { conferenceLink?: string }
}

export function publicEvent(row: EventFields, notes: boolean) {
  const { id, title, location, all_day, start_time, end_time } = row
  const link = row.conference_link ?? row.source_metadata?.conferenceLink
  return {
    id, title, location, all_day, start_time, end_time,
    description: notes ? row.description : null,
    conference_link: typeof link === 'string' ? safeConferenceHref(link) : null,
  }
}

export class EventShares {
  constructor(private db: SupabaseClient) {}

  async owned(id: string, owner: string, external: boolean, notes: boolean) {
    const fields = 'id,title,location,start_time,end_time,all_day,status'
    let query = this.db.from(external ? 'external_events' : 'user_events')
      .select([fields, external ? 'source_metadata' : 'conference_link', ...(notes ? ['description'] : [])].join(','))
      .eq('id', id).eq('user_id', owner)
    if (external) query = query.eq('is_stale', false)
    const { data } = await query.maybeSingle<EventFields & { status: string }>()
    if (!data || ['cancelled','canceled','deleted'].includes(data.status)) return null
    return publicEvent(data, notes)
  }

  async resolve(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) return null
    const { data } = await this.db.from('event_share_links')
      .select('event_id,owner_id,external,include_notes').eq('token_hash', digest(token)).maybeSingle()
    if (!data) return null
    const event = await this.owned(data.event_id, data.owner_id, data.external, data.include_notes)
    return event && { event, owner: data.owner_id as string }
  }

  async connected(owner: string, viewer: string) {
    if (owner === viewer) return false
    const { data } = await this.db.from('contact_connections').select('id').eq('status','active')
      .or(`and(user_a_id.eq.${owner},user_b_id.eq.${viewer}),and(user_b_id.eq.${owner},user_a_id.eq.${viewer})`)
      .limit(1)
    return Boolean(data?.length)
  }
}
