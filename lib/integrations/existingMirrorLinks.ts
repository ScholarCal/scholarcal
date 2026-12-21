import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

const BATCH_SIZE = 100

/** Reads only link identity, with bounded URLs and no assumption about API row caps. */
export class ExistingMirrorLinks {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async load(externalIds: string[]): Promise<{ ids: Set<string>; error: string | null }> {
    const uniqueIds = [...new Set(externalIds)]
    const ids = new Set<string>()
    for (let start = 0; start < uniqueIds.length; start += BATCH_SIZE) {
      const batch = uniqueIds.slice(start, start + BATCH_SIZE)
      let offset = 0
      while (true) {
        const { data, error } = await this.db.from('event_links')
          .select('external_event_id')
          .in('external_event_id', batch)
          .order('id')
          .range(offset, offset + BATCH_SIZE - 1)
        if (error || !data) return {
          ids: new Set(),
          error: 'Failed to query existing event links: ' + (error?.message ?? 'missing response'),
        }
        if (data.length === 0) break
        // Generated database types lag this table; keep the projection narrow.
        for (const row of data as Array<{ external_event_id: string }>) ids.add(row.external_event_id)
        // A short page is not proof of completion: deployments may cap rows
        // below BATCH_SIZE, and an external event can have multiple links.
        offset += data.length
      }
    }
    return { ids, error: null }
  }
}
