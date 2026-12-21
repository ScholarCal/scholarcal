/**
 * Minimal in-memory Supabase-like client for recording-request tests. Supports
 * the query shapes lib/companion/recordingRequests.ts uses, and records every
 * filter so tests can assert owner scoping.
 */
type Row = Record<string, any>
type Filter = { op: 'eq' | 'gt' | 'gte' | 'lte'; column: string; value: any }

export function fakeRecordingDb(seed: { requests?: Row[]; presence?: Row[]; events?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    companion_recording_requests: [...(seed.requests ?? [])],
    companion_presence: [...(seed.presence ?? [])],
    user_events: [...(seed.events ?? [])],
  }
  const filtersSeen: Array<{ table: string; filters: Filter[] }> = []
  const rpcCalls: Array<{ name: string; args: Row }> = []
  let nextId = 1

  function matches(row: Row, filters: Filter[]) {
    return filters.every(({ op, column, value }) => {
      const actual = row[column]
      if (op === 'eq') return actual === value
      const a = Date.parse(actual), b = Date.parse(value)
      return op === 'gt' ? a > b : op === 'gte' ? a >= b : a <= b
    })
  }

  function from(table: string) {
    const filters: Filter[] = []
    let mode: 'select' | 'insert' | 'update' = 'select'
    let payload: Row = {}
    let head = false
    let count = false
    let returning = false
    const run = () => {
      filtersSeen.push({ table, filters: [...filters] })
      const rows = tables[table]
      if (mode === 'insert') {
        if (table === 'companion_recording_requests' && payload.status === 'pending'
          && rows.some((row) => row.user_id === payload.user_id && row.status === 'pending')) {
          return { data: null, error: { code: '23505', message: 'duplicate key' } }
        }
        const row = { id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`, decided_at: null, ...payload }
        rows.push(row)
        return { data: row, error: null }
      }
      const hit = rows.filter((row) => matches(row, filters))
      if (mode === 'update') {
        for (const row of hit) Object.assign(row, payload)
        return { data: returning ? hit : null, error: null }
      }
      if (count) return { data: head ? null : hit, count: hit.length, error: null }
      return { data: hit, error: null }
    }
    const chain: any = {
      select(_columns?: string, options?: { count?: string; head?: boolean }) {
        if (mode !== 'select') returning = true
        if (options?.count) { count = true; head = Boolean(options.head) }
        return chain
      },
      insert(row: Row) { mode = 'insert'; payload = row; return chain },
      update(values: Row) { mode = 'update'; payload = values; return chain },
      eq(column: string, value: any) { filters.push({ op: 'eq', column, value }); return chain },
      gt(column: string, value: any) { filters.push({ op: 'gt', column, value }); return chain },
      gte(column: string, value: any) { filters.push({ op: 'gte', column, value }); return chain },
      lte(column: string, value: any) { filters.push({ op: 'lte', column, value }); return chain },
      order() { return chain },
      limit() { return chain },
      async single() { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
      async maybeSingle() { const result = run(); return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data } },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject)
      },
    }
    return chain
  }

  return {
    from,
    async rpc(name: string, args: Row) { rpcCalls.push({ name, args }); return { data: null, error: null } },
    tables,
    filtersSeen,
    rpcCalls,
  }
}
