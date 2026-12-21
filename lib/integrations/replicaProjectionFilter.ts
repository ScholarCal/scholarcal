import type { NormalizedEvent } from './types'
import { integrationErrorMessage } from './errorMessage'

type ReplicaProvider = 'google' | 'microsoft'

export function recurrenceMasterId(event: NormalizedEvent): string | null {
  const key = event.provider === 'google' ? 'recurringEventId' : 'seriesMasterId'
  const value = event.sourceMetadata?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Provider list APIs expand recurring series into individual occurrences. A
 * ScholarCal-owned series already has canonical local occurrences; importing
 * the provider expansion again would double-display and double-block every
 * occurrence. Exclude only expansions whose master ID belongs to a stored
 * ScholarCal replica. Provider-owned recurring events continue to import.
 */
export async function excludeCanonicalReplicaOccurrences(
  db: any,
  input: { userId: string; provider: ReplicaProvider; events: NormalizedEvent[] },
): Promise<NormalizedEvent[]> {
  const masterIds = Array.from(new Set(input.events.flatMap((event) => {
    const id = recurrenceMasterId(event)
    return id ? [id] : []
  })))
  if (masterIds.length === 0) return input.events

  const { data, error } = await db.from('event_replicas')
    .select('external_event_id')
    .eq('user_id', input.userId)
    .eq('provider', input.provider)
    .in('external_event_id', masterIds)
    .neq('state', 'deleted')
  if (error) {
    const code = String(error.code ?? '')
    if (code === '42P01' || code === 'PGRST205') return input.events
    throw new Error(`REPLICA_PROJECTION_FILTER_FAILED:${integrationErrorMessage(error)}`)
  }

  const canonicalMasterIds = new Set((data ?? []).flatMap((row: { external_event_id?: unknown }) => (
    typeof row.external_event_id === 'string' ? [row.external_event_id] : []
  )))
  return input.events.filter((event) => {
    const masterId = recurrenceMasterId(event)
    return !masterId || !canonicalMasterIds.has(masterId)
  })
}
