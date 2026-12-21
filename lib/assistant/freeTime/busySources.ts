/**
 * Where the owner's busy time is read from.
 *
 * Each source reads one table through a query the caller has already limited
 * to rows that count against the owner's time (AST-010, AST-016).
 */

import type { BusySpan } from '@/lib/scheduling/freeWindows'
import type { BusySpanSource } from './types'

type Result = { data: unknown[] | null; error: unknown }

/** The part of the PostgREST builder a busy read uses. */
export type BusySpanQuery = {
  lt(column: string, value: string): BusySpanQuery
  gt(column: string, value: string): BusySpanQuery
  order(column: string, options: { ascending: boolean }): BusySpanQuery
  limit(count: number): PromiseLike<Result>
}

const DEFAULT_BUSY_ROW_LIMIT = 1000

/** Busy time from any table with `start_time`, `end_time` and `all_day`. */
export class QueryBusySpanSource implements BusySpanSource {
  constructor(
    private readonly scopedQuery: () => BusySpanQuery,
    private readonly rowLimit = DEFAULT_BUSY_ROW_LIMIT,
  ) {}

  async busyBetween(startIso: string, endIso: string): Promise<BusySpan[]> {
    const { data, error } = await this.scopedQuery()
      .lt('start_time', endIso)
      .gt('end_time', startIso)
      .order('start_time', { ascending: true })
      .limit(this.rowLimit)
    if (error) throw error
    return (data ?? []) as BusySpan[]
  }
}

/**
 * A source the assistant can do without. When it cannot be read the owner
 * still gets open time from the other sources, and the failure is reported.
 */
export class OptionalBusySpanSource implements BusySpanSource {
  constructor(
    private readonly inner: BusySpanSource,
    private readonly onFailure: (error: unknown) => void = () => {},
  ) {}

  async busyBetween(startIso: string, endIso: string): Promise<BusySpan[]> {
    try {
      return await this.inner.busyBetween(startIso, endIso)
    } catch (error) {
      this.onFailure(error)
      return []
    }
  }
}

/** Busy time from several sources at once. */
export class CombinedBusySpanSource implements BusySpanSource {
  constructor(private readonly sources: readonly BusySpanSource[]) {}

  async busyBetween(startIso: string, endIso: string): Promise<BusySpan[]> {
    const spans = await Promise.all(this.sources.map((source) => source.busyBetween(startIso, endIso)))
    return spans.flat()
  }
}
