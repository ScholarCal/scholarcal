import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

export async function requireUser(supabase: SupabaseClient) {
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) {
    return { user: null, response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  }
  return { user, response: null }
}

export async function insertAudit(
  supabase: SupabaseClient,
  userId: string,
  entityType: string,
  entityId: string,
  eventType: string,
  payload: Record<string, unknown> = {},
) {
  await supabase.from('audit_events').insert({
    user_id: userId,
    entity_type: entityType,
    entity_id: entityId,
    event_type: eventType,
    actor_type: 'user',
    actor_id: userId,
    payload,
  })
}
