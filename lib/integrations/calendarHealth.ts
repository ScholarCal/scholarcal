import { feedFailed, isCanvasFeed, type CanvasFeedSummary } from './canvasFeedLinks'
import { needsAttention } from './connectionStatus'
import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

const names = { google: 'Google', microsoft: 'Outlook', canvas: 'Canvas' }
type HealthRow = { provider: string; status: string; last_sync_at: string | null }

export function calendarHealthContext(rows: HealthRow[], feeds: CanvasFeedSummary[] = []) {
  const links = feeds.filter(feed => feed.enabled !== false && isCanvasFeed(feed))
  const stale = rows.flatMap((row) => {
    if (row.provider === 'canvas' && row.status === 'revoked' && links.length) return []
    if (!Object.hasOwn(names, row.provider) || !needsAttention(row.status, row.last_sync_at)) return []
    const name = names[row.provider as keyof typeof names]
    const last = row.last_sync_at ? Date.parse(row.last_sync_at) : NaN
    return [
      name +
        (row.status === 'active' ? ' sync overdue or pending' : ' needs reconnect') +
        (Number.isFinite(last)
          ? ' (last sync ' + new Date(last).toISOString() + ')'
          : ' (no confirmed sync)'),
    ]
  })
  if (links.some(feedFailed)) stale.push('Canvas calendar feed failed (Update link, then Refresh now)')
  else if (links.some(link => needsAttention('active', link.last_synced_at))) stale.push('Canvas calendar feed overdue (Refresh now)')
  return stale.length
    ? '\nCalendar data may be stale: ' +
        stale.join(', ') +
        '. When answering about schedules or availability, disclose these gaps. Do not infer free time or missing events from stale data. Suggest Settings → Integrations.\n'
    : ''
}

export async function loadCalendarHealth(db: SupabaseClient<Database>, userId: string) {
  const { data, error } = await calendarIntegrations(db)
    .select('provider,status,last_sync_at')
    .eq('user_id', userId)
  if (error) throw error
  const feeds = await (db as any).from('calendar_subscriptions')
    .select('id,name,feed_url,enabled,last_synced_at,last_error,consecutive_failures')
    .eq('user_id', userId).eq('enabled', true)
  if (feeds.error) throw feeds.error
  return calendarHealthContext(data ?? [], feeds.data ?? [])
}

export function rejectedGrant(code: unknown): code is string {
  return (
    typeof code === 'string' &&
    [
      'invalid_grant',
      'expired_token',
      'revoked_token',
      'token_expired',
      'token_revoked',
      'expired',
      'revoked',
      'invalid_refresh_token',
      'refresh_token_expired',
      'refresh_token_revoked',
    ].includes(code)
  )
}
