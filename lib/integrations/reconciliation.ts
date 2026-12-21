import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

export type ReconciliationResult = {
  markedCount: number
  errors: string[]
}

// Keeps `.in()` filters well under PostgREST's URL length limit.
const LOOKUP_CHUNK_SIZE = 100

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

type PageResult<T> = { data: T[] | null; error: { message: string } | null }

/**
 * Reads every row of a filtered query. A short page is not proof of
 * completion: deployments may cap API rows below the requested range, and one
 * external event can have several links, so advance by the rows actually
 * returned until an empty page.
 */
async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<{ rows: T[]; error: { message: string } | null; largestPage: number }> {
  const rows: T[] = []
  let offset = 0
  let largestPage = 0
  while (true) {
    const { data, error } = await page(offset, offset + LOOKUP_CHUNK_SIZE - 1)
    if (error) return { rows, error, largestPage }
    if (!data || data.length === 0) return { rows, error: null, largestPage }
    largestPage = Math.max(largestPage, data.length)
    rows.push(...data)
    offset += data.length
  }
}

/**
 * For each external_event whose content changed during sync (identified by
 * their Supabase row IDs), find any linked user_events with status='confirmed'
 * and transition them to 'needs_review', emitting an audit event for each.
 *
 * Lookups, updates and audit inserts are batched, so the number of queries
 * grows with the number of chunks rather than with the number of events.
 */
export async function reconcileUpdatedEvents(
  supabase: SupabaseClient<Database>,
  userId: string,
  updatedExternalIds: string[]
): Promise<ReconciliationResult> {
  if (updatedExternalIds.length === 0) {
    return { markedCount: 0, errors: [] }
  }

  const errors: string[] = []
  const externalIds = [...new Set(updatedExternalIds)]
  const externalOrder = new Map(externalIds.map((id, index) => [id, index]))

  // Largest page any read returned. Every page is at most the deployment's API
  // row cap, so mutation chunks of this size can never have their returned
  // representation truncated by that cap.
  let largestObservedPage = 0

  // The first changed external event (in input order) is credited in the audit.
  const externalByUserEvent = new Map<string, string>()
  for (const ids of chunk(externalIds, LOOKUP_CHUNK_SIZE)) {
    const { rows: links, error: linksError, largestPage: linksPage } = await readAllPages<{ user_event_id: string; external_event_id: string }>(
      (from, to) => supabase
        .from('event_links')
        .select('user_event_id, external_event_id')
        .in('external_event_id', ids)
        .eq('link_type', 'source')
        .order('id')
        .range(from, to),
    )

    largestObservedPage = Math.max(largestObservedPage, linksPage)
    if (linksError) {
      for (const id of ids) errors.push(`event_links query failed for ${id}: ${linksError.message}`)
      continue
    }

    for (const link of links) {
      const current = externalByUserEvent.get(link.user_event_id)
      if (
        current === undefined ||
        (externalOrder.get(link.external_event_id) ?? Infinity) < (externalOrder.get(current) ?? Infinity)
      ) {
        externalByUserEvent.set(link.user_event_id, link.external_event_id)
      }
    }
  }

  if (externalByUserEvent.size === 0) return { markedCount: 0, errors }

  const confirmedIds: string[] = []
  for (const ids of chunk([...externalByUserEvent.keys()], LOOKUP_CHUNK_SIZE)) {
    const { rows: userEvents, error: ueError, largestPage: eventsPage } = await readAllPages<{ id: string; status: string }>(
      (from, to) => supabase
        .from('user_events')
        .select('id, status')
        .in('id', ids)
        .eq('user_id', userId)
        .order('id')
        .range(from, to),
    )

    largestObservedPage = Math.max(largestObservedPage, eventsPage)
    if (ueError) {
      for (const id of ids) errors.push(`user_events query failed for ${id}: ${ueError.message}`)
      continue
    }

    for (const userEvent of userEvents) {
      if (userEvent.status === 'confirmed') confirmedIds.push(userEvent.id)
    }
  }

  // Only returned ids are audited, and a transition that commits without
  // being returned is never retried (the row is no longer 'confirmed'). So a
  // guarded update must never cover more rows than one response can carry:
  // chunk at the largest page a read actually returned (<= the API row cap),
  // never above LOOKUP_CHUNK_SIZE. A response shorter than its chunk then
  // means the missing rows genuinely changed status concurrently.
  const updateChunkSize = Math.max(1, Math.min(LOOKUP_CHUNK_SIZE, largestObservedPage || 1))
  let markedCount = 0
  for (const ids of chunk(confirmedIds, updateChunkSize)) {
    const { data: updated, error: updateError } = await supabase
      .from('user_events')
      .update({ status: 'needs_review' })
      .in('id', ids)
      .eq('user_id', userId)
      .eq('status', 'confirmed')
      .select('id')

    if (updateError) {
      for (const id of ids) errors.push(`Failed to mark needs_review for ${id}: ${updateError.message}`)
      continue
    }

    const updatedIds = (updated ?? []).map((row) => row.id)
    if (updatedIds.length === 0) continue
    markedCount += updatedIds.length

    const { error: auditError } = await supabase.from('audit_events').insert(
      updatedIds.map((id) => ({
        user_id: userId,
        entity_type: 'user_event',
        entity_id: id,
        event_type: 'needs_review',
        actor_type: 'system',
        payload: {
          reason: 'external_event_changed',
          external_event_id: externalByUserEvent.get(id) ?? null,
        },
      }))
    )

    if (auditError) {
      errors.push(`audit insert failed for ${updatedIds.join(', ')}: ${auditError.message}`)
    }
  }

  return { markedCount, errors }
}
