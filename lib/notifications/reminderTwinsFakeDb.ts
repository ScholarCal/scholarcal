/**
 * In-memory stand-in for the few PostgREST calls the reminder twin rule makes
 * (REM-013). Test-only: supports select/eq/neq/is/not-is/in/limit/maybeSingle
 * on `user_events`, a single-row `user_settings` read, and records RPC calls.
 */
type Row = Record<string, any>

function sameValue(column: string, a: unknown, b: unknown) {
  if (column.endsWith('_time') && a != null && b != null) {
    return new Date(String(a)).getTime() === new Date(String(b)).getTime()
  }
  return a === b
}

class Query implements PromiseLike<{ data: any; error: any }> {
  private filters: Array<(row: Row) => boolean> = []
  private max = Infinity

  constructor(private rows: Row[], private fail: string | null, private log: Array<{ table: string; filters: string[] }>, private table: string, private anyUser = false) {}

  private note(text: string) {
    this.log[this.log.length - 1].filters.push(text)
  }

  select(_columns?: string) { return this }
  eq(column: string, value: unknown) {
    this.note(`eq:${column}`)
    if (!(this.anyUser && column === 'user_id')) this.filters.push((row) => sameValue(column, row[column], value))
    return this
  }
  neq(column: string, value: unknown) { this.note(`neq:${column}`); this.filters.push((row) => row[column] !== value); return this }
  is(column: string, value: null) { this.note(`is:${column}`); this.filters.push((row) => (row[column] ?? null) === value); return this }
  not(column: string, op: string, value: null) {
    this.note(`not:${column}`)
    if (op !== 'is') throw new Error(`unsupported not(${op})`)
    this.filters.push((row) => (row[column] ?? null) !== value)
    return this
  }
  in(column: string, values: unknown[]) { this.note(`in:${column}`); this.filters.push((row) => values.some((value) => sameValue(column, row[column], value))); return this }
  limit(count: number) { this.max = count; return this }

  private result() {
    if (this.fail) return { data: null, error: { message: this.fail } }
    return { data: this.rows.filter((row) => this.filters.every((filter) => filter(row))).slice(0, this.max), error: null }
  }

  async maybeSingle() {
    const { data, error } = this.result()
    return { data: data?.[0] ?? null, error }
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return Promise.resolve(this.result()).then(onfulfilled, onrejected)
  }
}

export function fakeTwinDb({
  events,
  settings = { notify_in_app: true, notify_push: true, notify_email: false, notify_sms: false, timezone: 'America/New_York' },
  failUserEvents = null,
  rpcResult,
}: {
  events: Row[]
  settings?: Row
  failUserEvents?: string | null
  rpcResult?: (name: string, args: any) => { data: any; error: any }
}) {
  const rpcCalls: Array<{ name: string; args: any }> = []
  const queries: Array<{ table: string; filters: string[] }> = []
  const db = {
    rpc: async (name: string, args: any) => {
      rpcCalls.push({ name, args })
      if (rpcResult) return rpcResult(name, args)
      return { data: { planned: args?.p_jobs?.length ?? 0, cancelled: 0 }, error: null }
    },
    from: (table: string) => {
      queries.push({ table, filters: [] })
      if (table === 'user_events') return new Query(events, failUserEvents, queries, table)
      if (table === 'user_settings') return new Query([{ user_id: 'any', ...settings }], null, queries, table, true)
      throw new Error(`unexpected table ${table}`)
    },
  }
  /** Jobs planned for one event by its most recent sync_event_notification_jobs call. */
  const plannedJobs = (eventId: string) => {
    const calls = rpcCalls.filter((call) => call.name === 'sync_event_notification_jobs' && call.args.p_event_id === eventId)
    return calls.length ? calls[calls.length - 1].args.p_jobs as any[] : undefined
  }
  return { db, rpcCalls, queries, plannedJobs }
}
