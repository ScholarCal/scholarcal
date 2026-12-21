/**
 * Reads events that live only in a connected Google, Outlook or Canvas
 * calendar (`external_events`) for the assistant.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-016. The caller passes a query already
 * limited to the owner's current (not stale) rows. These events are shown to
 * the assistant as view only: they have no ScholarCal id to update.
 */

import { localHourInstant } from '@/lib/scheduling/freeWindows'
import { overlapRows, type AssistantEventQuery } from './supabaseEventReader'
import type { AssistantEventReader, AssistantEventRow, EventSpan } from './types'

const DAY_MS = 86_400_000
/** Only letters, digits and `%` may enter a filter string. */
const SAFE_PATTERN = /^[a-z0-9%]+$/

export type ConnectedEventRow = {
  id: string
  external_calendar_id?: string
  provider: string
  title: string
  location?: string | null
  start_time: string
  end_time: string
  all_day?: boolean | null
}

/** Tells which connected events are copies of an event ScholarCal already has. */
export interface MirroredEventLookup {
  /** The ids, out of `connectedEventIds`, that mirror a ScholarCal event. */
  mirrored(connectedEventIds: readonly string[]): Promise<ReadonlySet<string>>
}

export type ConnectedReaderOptions = {
  /** The owner's IANA timezone, used to place all-day entries on their day. */
  timezone: string
  /** Upcoming connected events shown without being asked for. */
  nearbyLimit?: number
  live?: (span: Pick<EventSpan, 'startIso' | 'endIso'>, stored: ConnectedEventRow[]) => Promise<ConnectedEventRow[]>
  nearbyDays?: number
}

type Result = { data: unknown[] | null; error: unknown }

export class ConnectedCalendarEventReader implements AssistantEventReader {
  private readonly nearbyLimit: number
  private readonly nearbyDays: number

  constructor(
    private readonly scopedQuery: () => AssistantEventQuery,
    private readonly mirrors: MirroredEventLookup,
    private readonly options: ConnectedReaderOptions,
  ) {
    this.nearbyLimit = options.nearbyLimit ?? 25
    this.nearbyDays = options.nearbyDays ?? 60
  }

  async nearby(now: Date): Promise<AssistantEventRow[]> {
    const span = { startIso: now.toISOString(), endIso: new Date(now.getTime() + this.nearbyDays * DAY_MS).toISOString() }
    return this.overlapping(span, this.nearbyLimit)
  }

  async overlapping(span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number, options?: { live: boolean }): Promise<AssistantEventRow[]> {
    // Read a day wider on each side: an all-day entry is stored at UTC
    // midnight, which can fall on the neighbouring day in the owner's timezone.
    const rows = this.rows(await overlapRows(() => this.scopedQuery()
      .lt('start_time', shift(span.endIso, DAY_MS))
      .gt('end_time', shift(span.startIso, -DAY_MS))
      .order('end_time', { ascending: true }), limit + 20, options?.live))
    const merged = this.options.live && (options?.live || !Number.isFinite(limit)) ? await this.options.live(span, rows) : rows
    return (await this.present(merged, span)).slice(0, limit)
  }

  async titled(
    patterns: readonly string[],
    span: Pick<EventSpan, 'startIso' | 'endIso'>,
    limit: number,
  ): Promise<AssistantEventRow[]> {
    const safe = patterns.filter((pattern) => SAFE_PATTERN.test(pattern))
    if (safe.length === 0) return []
    const rows = this.rows(await this.scopedQuery()
      .or(safe.map((pattern) => `title.ilike.${pattern}`).join(','))
      .lt('start_time', shift(span.endIso, DAY_MS))
      .gt('end_time', shift(span.startIso, -DAY_MS))
      .order('end_time', { ascending: true })
      .limit(limit))
    return this.present(rows, span)
  }

  private rows(result: Result): ConnectedEventRow[] {
    if (result.error) throw result.error
    return (result.data ?? []) as ConnectedEventRow[]
  }

  /** Placed on the owner's days, inside the span, without copies of ScholarCal events. */
  private async present(rows: ConnectedEventRow[], span: Pick<EventSpan, 'startIso' | 'endIso'>): Promise<AssistantEventRow[]> {
    if (rows.length === 0) return []
    const mirrored = await this.mirrors.mirrored(rows.map((row) => row.id).filter(id => !id.startsWith('live:')))
    return rows
      .filter((row) => !mirrored.has(row.id))
      .map((row) => this.place(row))
      .filter((row) => row.start_time < span.endIso && (row.end_time > span.startIso || row.start_time >= span.startIso))
      .sort((left, right) => left.start_time.localeCompare(right.start_time))
  }

  private place(row: ConnectedEventRow): AssistantEventRow {
    const base = {
      // Not a ScholarCal id: nothing can be updated through it.
      id: `connected:${row.id}`,
      title: row.title.replace(/^\[(?:canvas|google|local|microsoft)\]\s*/i, '').trim(),
      location: row.location ?? null,
      source: row.provider,
      all_day: row.all_day ?? false,
      view_only: true,
    }
    // A Canvas item sits on its due date, which is its end; the start can be
    // the day it unlocked, weeks earlier.
    if (row.provider === 'canvas') return { ...base, all_day: false, start_time: row.end_time, end_time: row.end_time }
    if (row.all_day) {
      return {
        ...base,
        start_time: this.localMidnight(row.start_time),
        end_time: this.localMidnight(row.end_time),
      }
    }
    return { ...base, start_time: new Date(row.start_time).toISOString(), end_time: new Date(row.end_time).toISOString() }
  }

  /** The owner's midnight on the calendar date an all-day entry was stored with. */
  private localMidnight(storedUtcMidnight: string): string {
    const stored = new Date(storedUtcMidnight)
    const noon = new Date(Date.UTC(stored.getUTCFullYear(), stored.getUTCMonth(), stored.getUTCDate(), 12))
    return new Date(localHourInstant(noon, this.options.timezone, 0, 0)).toISOString()
  }
}

function shift(iso: string, byMs: number): string {
  return new Date(Date.parse(iso) + byMs).toISOString()
}

/**
 * Reads from several calendars as one. A reader that fails is skipped and
 * reported, so a connected calendar that cannot be read never hides the
 * owner's ScholarCal events.
 */
export class CombinedAssistantEventReader implements AssistantEventReader {
  constructor(
    private readonly primary: AssistantEventReader,
    private readonly extras: readonly AssistantEventReader[],
    private readonly onExtraFailure: (error: unknown) => void = () => {},
  ) {}

  nearby(now: Date): Promise<AssistantEventRow[]> {
    return this.merge((reader) => reader.nearby(now))
  }

  async overlapping(span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number): Promise<AssistantEventRow[]> {
    return (await this.merge((reader) => reader.overlapping(span, limit))).slice(0, limit)
  }

  async titled(patterns: readonly string[], span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number): Promise<AssistantEventRow[]> {
    return (await this.merge((reader) => reader.titled(patterns, span, limit))).slice(0, limit)
  }

  private async merge(read: (reader: AssistantEventReader) => Promise<AssistantEventRow[]>): Promise<AssistantEventRow[]> {
    const [own, ...others] = await Promise.all([
      read(this.primary),
      ...this.extras.map((reader) => read(reader).catch((error): AssistantEventRow[] => {
        this.onExtraFailure(error)
        return []
      })),
    ])
    return [...own, ...others.flat()].sort((left, right) => left.start_time.localeCompare(right.start_time))
  }
}
