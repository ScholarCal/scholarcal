import { randomUUID } from 'node:crypto'

/**
 * Test-only in-memory stand-in for the supabase-js builder used by note
 * sharing and organization tags. Every filter (eq/neq/in/is/not is/ilike) is
 * applied to real rows, so a missing `.eq('user_id', ...)` shows up as a leak
 * in a test instead of passing against a canned response. Like the service
 * role, it applies no RLS: the code under test must filter by the caller.
 */

type Row = Record<string, any>
type Predicate = (row: Row) => boolean

export type FakeAuthUser = { id: string; email: string; user_metadata?: Record<string, unknown> }

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1
  return String(a) < String(b) ? -1 : 1
}

export class NotesFakeDb {
  tables: Record<string, Row[]> = {}
  users: FakeAuthUser[] = []
  /** Unique keys per table, checked on insert/upsert (Postgres 23505). */
  unique: Record<string, string[][]> = {
    note_shares: [['note_id', 'shared_with_user_id']],
    notification_queue: [['idempotency_key']],
  }
  calls: Array<{ table: string; op: string; filters: string[]; payload?: unknown }> = []

  constructor(seed: Record<string, Row[]> = {}, users: FakeAuthUser[] = []) {
    for (const [table, rows] of Object.entries(seed)) this.tables[table] = rows.map((row) => ({ ...row }))
    this.users = users
  }

  rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }

  from(table: string) {
    return new NotesFakeQuery(this, table)
  }

  async rpc(fn: string, args: Record<string, any>) {
    if (fn === 'get_supabase_user_id_by_email') {
      const email = String(args.p_email ?? '').trim().toLowerCase()
      const user = this.users.find((candidate) => candidate.email.toLowerCase() === email)
      return { data: user?.id ?? null, error: null }
    }
    return { data: null, error: { message: `rpc ${fn} not faked` } }
  }

  auth = {
    admin: {
      getUserById: async (id: string) => {
        const user = this.users.find((candidate) => candidate.id === id)
        return { data: { user: user ?? null }, error: user ? null : { message: 'User not found' } }
      },
    },
  }
}

class NotesFakeQuery implements PromiseLike<any> {
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: any = null
  private predicates: Predicate[] = []
  private filters: string[] = []
  private orders: Array<{ column: string; ascending: boolean }> = []
  private window: { from: number; to: number } | null = null
  private max: number | null = null
  private mode: 'many' | 'single' | 'maybeSingle' = 'many'
  private returning = false
  private onConflict: string[] = []
  private ignoreDuplicates = false

  constructor(private readonly db: NotesFakeDb, private readonly table: string) {}

  select(_columns?: string, _options?: unknown) {
    if (this.op !== 'select') this.returning = true
    return this
  }
  insert(payload: any) { this.op = 'insert'; this.payload = Array.isArray(payload) ? payload : [payload]; return this }
  upsert(payload: any, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert'
    this.payload = Array.isArray(payload) ? payload : [payload]
    this.onConflict = (options?.onConflict ?? 'id').split(',').map((key) => key.trim())
    this.ignoreDuplicates = options?.ignoreDuplicates === true
    return this
  }
  update(payload: any) { this.op = 'update'; this.payload = payload; return this }
  delete() { this.op = 'delete'; return this }

  private where(label: string, predicate: Predicate) {
    this.filters.push(label)
    this.predicates.push(predicate)
    return this
  }
  eq(column: string, value: unknown) { return this.where(`eq:${column}`, (row) => row[column] === value) }
  neq(column: string, value: unknown) { return this.where(`neq:${column}`, (row) => row[column] !== value && row[column] !== null && row[column] !== undefined) }
  in(column: string, values: unknown[]) { return this.where(`in:${column}`, (row) => values.includes(row[column])) }
  is(column: string, value: null | boolean) { return this.where(`is:${column}`, (row) => (row[column] ?? null) === value) }
  not(column: string, operator: string, value: unknown) {
    if (operator !== 'is' || value !== null) throw new Error(`NotesFakeDb: unsupported not.${operator}`)
    return this.where(`not:${column}`, (row) => row[column] !== null && row[column] !== undefined)
  }
  ilike(column: string, pattern: string) {
    const needle = pattern.replace(/^%|%$/g, '').toLowerCase()
    return this.where(`ilike:${column}`, (row) => String(row[column] ?? '').toLowerCase().includes(needle))
  }
  order(column: string, options?: { ascending?: boolean }) { this.orders.push({ column, ascending: options?.ascending ?? true }); return this }
  range(from: number, to: number) { this.window = { from, to }; return this }
  limit(count: number) { this.max = count; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybeSingle'; return this }

  private matches(row: Row) { return this.predicates.every((predicate) => predicate(row)) }

  private conflictFor(rows: Row[], incoming: Row): Row | undefined {
    for (const keys of this.db.unique[this.table] ?? []) {
      const hit = rows.find((row) => keys.every((key) => row[key] !== undefined && row[key] === incoming[key]))
      if (hit) return hit
    }
    return undefined
  }

  private shape(rows: Row[]) {
    const data = rows.map((row) => ({ ...row }))
    if (this.mode === 'single') {
      return data.length === 1
        ? { data: data[0], error: null, count: null }
        : { data: null, error: { code: 'PGRST116', message: 'not exactly one row' }, count: null }
    }
    if (this.mode === 'maybeSingle') return { data: data[0] ?? null, error: null, count: null }
    return { data, error: null, count: data.length }
  }

  private execute() {
    const rows = this.db.rows(this.table)
    this.db.calls.push({ table: this.table, op: this.op, filters: this.filters, payload: this.payload })
    if (this.op === 'insert' || this.op === 'upsert') {
      const written: Row[] = []
      for (const incoming of this.payload as Row[]) {
        const existing = this.op === 'upsert'
          ? rows.find((row) => this.onConflict.every((key) => row[key] === incoming[key]))
          : undefined
        if (existing) {
          if (!this.ignoreDuplicates) {
            Object.assign(existing, incoming)
            written.push(existing)
          }
          continue
        }
        if (this.conflictFor(rows, incoming)) {
          return { data: null, error: { code: '23505', message: 'duplicate key' }, count: null }
        }
        const row = { id: randomUUID(), created_at: new Date().toISOString(), ...incoming }
        rows.push(row)
        written.push(row)
      }
      return this.returning ? this.shape(written) : { data: null, error: null, count: null }
    }
    if (this.op === 'update') {
      const hit = rows.filter((row) => this.matches(row))
      for (const row of hit) Object.assign(row, this.payload)
      return this.returning ? this.shape(hit) : { data: null, error: null, count: null }
    }
    if (this.op === 'delete') {
      const hit = rows.filter((row) => this.matches(row))
      this.db.tables[this.table] = rows.filter((row) => !this.matches(row))
      return this.returning ? this.shape(hit) : { data: null, error: null, count: hit.length }
    }
    let result = rows.filter((row) => this.matches(row))
    const total = result.length
    for (const { column, ascending } of [...this.orders].reverse()) {
      result = [...result].sort((a, b) => (ascending ? 1 : -1) * compare(a[column], b[column]))
    }
    if (this.window) result = result.slice(this.window.from, this.window.to + 1)
    if (this.max !== null) result = result.slice(0, this.max)
    const shaped = this.shape(result)
    return this.mode === 'many' ? { ...shaped, count: total } : shaped
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.execute()).then(onfulfilled, onrejected)
  }
}
