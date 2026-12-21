import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/supabase'

type IngestAudit = {
  user_id: string
  entity_type: 'external_event'
  entity_id: string
  event_type: 'ingest'
  actor_type: 'system'
  subject_id: string
  subject_table: 'external_events'
  payload: Json
}

/** Buffers ancillary audit writes; canonical event/link writes remain per event. */
export class IngestAuditBatch {
  private pending: IngestAudit[] = []
  private errors: string[] = []
  constructor(private readonly db: SupabaseClient<Database>) {}

  async record(audit: IngestAudit): Promise<void> {
    this.pending.push(audit)
    if (this.pending.length >= 100) await this.flush()
  }

  async finish(): Promise<string[]> {
    await this.flush()
    return [...this.errors]
  }

  private async flush(): Promise<void> {
    if (!this.pending.length) return
    const rows = this.pending
    this.pending = []
    // Generated database types omit this table's additive audit fields.
    const { error } = await this.db.from('audit_events').insert(rows as never[])
    if (error) this.errors.push('Failed to insert audit_events: ' + error.message)
  }
}
