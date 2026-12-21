/**
 * Which of the user's events the scheduling assistant is shown.
 *
 * The list is capped, so the order decides what survives the cap. Sorting the
 * whole window (30 days back to a year ahead) by `updated_at` evicted a class
 * created once at the start of term; sorting it by `start_time` ascending kept
 * only the oldest rows — on an account with more than 50 events in the past
 * month (the owner's has ~170) the assistant saw no upcoming event at all.
 *
 * So the two halves are read separately: the next `upcomingLimit` events from
 * now, and the most recent `recentLimit` before now (for "move yesterday's
 * thing"), returned in chronological order.
 */

export const ACTIVE_EVENT_FILTER = 'status.is.null,status.not.in.(canceled,cancelled)'

type EventQuery = {
  or(filter: string): EventQuery
  gte(column: string, value: string): EventQuery
  lt(column: string, value: string): EventQuery
  lte(column: string, value: string): EventQuery
  order(column: string, options: { ascending: boolean }): EventQuery
  limit(count: number): PromiseLike<{ data: unknown[] | null; error: unknown }>
}

export type RelevantEventsOptions = {
  now?: Date
  pastDays?: number
  futureDays?: number
  upcomingLimit?: number
  recentLimit?: number
}

export async function loadRelevantAssistantEvents<T extends { start_time: string }>(
  baseQuery: () => EventQuery,
  options: RelevantEventsOptions = {},
): Promise<{ data: T[]; error: unknown }> {
  const now = options.now ?? new Date()
  const nowIso = now.toISOString()
  const startIso = new Date(now.getTime() - (options.pastDays ?? 30) * 86_400_000).toISOString()
  const endIso = new Date(now.getTime() + (options.futureDays ?? 366) * 86_400_000).toISOString()

  const [upcoming, recent] = await Promise.all([
    baseQuery().or(ACTIVE_EVENT_FILTER)
      .gte('start_time', nowIso)
      .lte('start_time', endIso)
      .order('start_time', { ascending: true })
      .limit(options.upcomingLimit ?? 40),
    baseQuery().or(ACTIVE_EVENT_FILTER)
      .gte('start_time', startIso)
      .lt('start_time', nowIso)
      .order('start_time', { ascending: false })
      .limit(options.recentLimit ?? 10),
  ])

  const recentRows = ((recent.data ?? []) as T[]).slice().reverse()
  const upcomingRows = (upcoming.data ?? []) as T[]
  return { data: [...recentRows, ...upcomingRows], error: upcoming.error ?? recent.error ?? null }
}
