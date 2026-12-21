import { MAX_AGENT_EVENT_LIST } from '@/lib/events/agentEvents'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createConnectedReader } from '@/lib/assistant/eventContext/liveConnected'

export async function publicConnectedEvents(db: SupabaseClient, userId: string, span: { start: string; end: string }) {
  let partial = false
  const report = (source: string) => {
    partial = true
    console.warn('[public.connected] incomplete calendar read', { source })
  }
  try {
    const { data, error } = await db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
    if (error) throw error
    const reader = createConnectedReader(db, userId, data?.timezone || 'UTC', new Date(), report)
    const rows = await reader.overlapping({
      startIso: new Date(span.start).toISOString(), endIso: new Date(span.end).toISOString(),
    }, MAX_AGENT_EVENT_LIST + 1, { live: true })
    const events = rows.map(({ title, start_time, end_time, all_day, source }) => ({
      title, start_time, end_time, all_day, provider: source, view_only: true as const,
    }))
    return { events, partial }
  } catch {
    report('connected')
    return { events: [], partial }
  }
}
