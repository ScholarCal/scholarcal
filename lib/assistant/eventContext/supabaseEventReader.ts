/**
 * Reads the assistant's events from `user_events` through a PostgREST query.
 *
 * The caller passes a query that is already limited to what the owner may read
 * (their own events and their shared calendars) and already selects the
 * columns; this class only adds the time range, the title match, and the cap.
 */

import { ACTIVE_EVENT_FILTER, loadRelevantAssistantEvents } from '../relevantEvents'
import type { AssistantEventReader, AssistantEventRow, EventSpan } from './types'

type Result = { data: unknown[] | null; error: unknown }

/** The part of the PostgREST builder this reader uses. */
export type AssistantEventQuery = {
  gte(column: string, value: string): AssistantEventQuery
  lt(column: string, value: string): AssistantEventQuery
  gt(column: string, value: string): AssistantEventQuery
  lte(column: string, value: string): AssistantEventQuery
  or(filters: string): AssistantEventQuery
  order(column: string, options: { ascending: boolean }): AssistantEventQuery
  range(from: number, to: number): PromiseLike<Result>
  limit(count: number): PromiseLike<Result>
}

// Use a fresh builder for each page. Equal timestamps are common for all-day events.
export async function overlapRows(query: () => AssistantEventQuery, limit: number, paginate = false): Promise<Result> {
  if (!paginate && Number.isFinite(limit)) return query().limit(limit)
  const data: unknown[] = []
  const pageSize = 250
  for (;;) {
    const page = await query().order('id', { ascending: true }).range(data.length, Math.min(limit, data.length + pageSize) - 1)
    if (page.error) throw page.error
    data.push(...(page.data ?? []))
    if (data.length >= limit || !page.data || page.data.length < pageSize) return { data, error: null }
  }
}

/** Only letters, digits and `%` may enter a filter string. */
const SAFE_PATTERN = /^[a-z0-9%]+$/

export class SupabaseAssistantEventReader implements AssistantEventReader {
  constructor(private readonly scopedQuery: () => AssistantEventQuery) {}

  async nearby(now: Date): Promise<AssistantEventRow[]> {
    const { data, error } = await loadRelevantAssistantEvents<AssistantEventRow>(this.scopedQuery, { now })
    if (error) throw error
    return data
  }

  async overlapping(span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number): Promise<AssistantEventRow[]> {
    // Starts before the span ends and ends after it starts. An all-day event
    // is stored with its end at the next midnight, so "after" is strict.
    return this.rows(await overlapRows(() => this.scopedQuery().or(ACTIVE_EVENT_FILTER)
      .lt('start_time', span.endIso)
      .gt('end_time', span.startIso)
      .order('start_time', { ascending: true }), limit))
  }

  async titled(
    patterns: readonly string[],
    span: Pick<EventSpan, 'startIso' | 'endIso'>,
    limit: number,
  ): Promise<AssistantEventRow[]> {
    const safe = patterns.filter((pattern) => SAFE_PATTERN.test(pattern))
    if (safe.length === 0) return []
    return this.rows(await this.scopedQuery().or(ACTIVE_EVENT_FILTER)
      .or(safe.map((pattern) => `title.ilike.${pattern}`).join(','))
      .gte('start_time', span.startIso)
      .lt('start_time', span.endIso)
      .order('start_time', { ascending: true })
      .limit(limit))
  }

  private rows(result: Result): AssistantEventRow[] {
    if (result.error) throw result.error
    return (result.data ?? []) as AssistantEventRow[]
  }
}
