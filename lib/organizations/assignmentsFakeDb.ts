/**
 * In-memory Supabase stand-in for the organization assignment/work tests.
 *
 * Filters are APPLIED to the stored rows (eq, neq, in, is, not-is, ilike, gte,
 * lt, lte, gt), so a query that forgets to filter by the caller returns rows
 * it should not. Writes mutate the tables, upserts honour `onConflict` and
 * `ignoreDuplicates`, and `rpc('get_supabase_user_id_by_email')` reads the
 * fake auth users. Test-only: nothing in production imports this file.
 */

type Row = Record<string, any>
type Filter = (row: Row) => boolean

export type FakeUser = { id: string; email: string; name?: string }

export type FakeTables = Record<string, Row[]>

let idCounter = 0
function nextId() {
  idCounter += 1
  return `00000000-0000-4000-8000-${String(idCounter).padStart(12, '0')}`
}

function likeToRegExp(pattern: string) {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

class Query {
  private filters: Filter[] = []
  private orderBy: { column: string; ascending: boolean }[] = []
  private max: number | null = null
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: Row[] = []
  private patch: Row = {}
  private returning = false
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  private headCount = false

  constructor(private db: FakeOrgDb, private table: string) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (this.op === 'select') this.headCount = Boolean(options?.head)
    else this.returning = true
    return this
  }
  insert(rows: Row | Row[]) { this.op = 'insert'; this.payload = Array.isArray(rows) ? rows : [rows]; return this }
  upsert(rows: Row | Row[], options: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = 'upsert'; this.payload = Array.isArray(rows) ? rows : [rows]; this.upsertOptions = options; return this
  }
  update(patch: Row) { this.op = 'update'; this.patch = patch; return this }
  delete() { this.op = 'delete'; return this }

  eq(column: string, value: unknown) { this.filters.push(row => row[column] === value); return this }
  neq(column: string, value: unknown) { this.filters.push(row => row[column] !== value); return this }
  in(column: string, values: unknown[]) { this.filters.push(row => values.includes(row[column])); return this }
  is(column: string, value: null | boolean) { this.filters.push(row => (row[column] ?? null) === value); return this }
  not(column: string, operator: string, value: unknown) {
    if (operator !== 'is') throw new Error(`fake not(${operator}) unsupported`)
    this.filters.push(row => (row[column] ?? null) !== value)
    return this
  }
  ilike(column: string, pattern: string) {
    const re = likeToRegExp(pattern)
    this.filters.push(row => typeof row[column] === 'string' && re.test(row[column]))
    return this
  }
  gte(column: string, value: any) { this.filters.push(row => row[column] >= value); return this }
  gt(column: string, value: any) { this.filters.push(row => row[column] > value); return this }
  lte(column: string, value: any) { this.filters.push(row => row[column] <= value); return this }
  lt(column: string, value: any) { this.filters.push(row => row[column] < value); return this }
  order(column: string, options: { ascending?: boolean } = {}) { this.orderBy.push({ column, ascending: options.ascending !== false }); return this }
  limit(count: number) { this.max = count; return this }

  async maybeSingle() {
    const { data, error } = await this.run()
    if (error) return { data: null, error }
    const rows = Array.isArray(data) ? data : data ? [data] : []
    if (rows.length > 1) return { data: null, error: { message: 'multiple rows', code: 'PGRST116' } }
    return { data: rows[0] ?? null, error: null }
  }
  async single() {
    const result = await this.maybeSingle()
    if (!result.error && !result.data) return { data: null, error: { message: 'no rows', code: 'PGRST116' } }
    return result
  }
  then<T>(resolve: (value: { data: any; error: any; count?: number }) => T, reject?: (error: unknown) => T) {
    return this.run().then(resolve, reject)
  }

  private matching() {
    return this.db.rows(this.table).filter(row => this.filters.every(filter => filter(row)))
  }

  private async run(): Promise<{ data: any; error: any; count?: number }> {
    this.db.calls.push({ table: this.table, op: this.op })
    const failure = this.db.failOn.get(`${this.table}:${this.op}`)
    if (failure) return { data: null, error: { message: failure } }
    if (this.op === 'select') {
      let rows = this.matching().map(row => ({ ...row }))
      for (const { column, ascending } of [...this.orderBy].reverse()) {
        rows = rows.sort((a, b) => (a[column] === b[column] ? 0 : (a[column] > b[column] ? 1 : -1) * (ascending ? 1 : -1)))
      }
      if (this.max !== null) rows = rows.slice(0, this.max)
      if (this.headCount) return { data: null, error: null, count: rows.length }
      return { data: rows, error: null, count: rows.length }
    }
    if (this.op === 'insert' || this.op === 'upsert') {
      const table = this.db.rows(this.table)
      const conflict = (this.upsertOptions.onConflict ?? '').split(',').map(s => s.trim()).filter(Boolean)
      const written: Row[] = []
      for (const input of this.payload) {
        const unique = this.db.uniqueKeys[this.table] ?? []
        const keys = this.op === 'upsert' && conflict.length ? [conflict] : unique
        const clash = keys
          .map(cols => table.find(row => cols.every(col => row[col] === input[col])))
          .find(Boolean)
        if (clash) {
          if (this.op === 'insert') return { data: null, error: { message: 'duplicate key value', code: '23505' } }
          if (this.upsertOptions.ignoreDuplicates) continue
          Object.assign(clash, input)
          written.push({ ...clash })
          continue
        }
        const row = { id: input.id ?? (this.db.generatesIds(this.table) ? nextId() : undefined), ...input }
        if (row.id === undefined) delete row.id
        table.push(row)
        written.push({ ...row })
      }
      return { data: this.returning ? written : null, error: null }
    }
    if (this.op === 'update') {
      const rows = this.matching()
      for (const row of rows) Object.assign(row, this.patch)
      return { data: this.returning ? rows.map(row => ({ ...row })) : null, error: null }
    }
    const doomed = new Set(this.matching())
    this.db.tables[this.table] = this.db.rows(this.table).filter(row => !doomed.has(row))
    return { data: this.returning ? [...doomed] : null, error: null }
  }
}

export class FakeOrgDb {
  tables: FakeTables
  users: FakeUser[]
  calls: { table: string; op: string }[] = []
  failOn = new Map<string, string>()
  uniqueKeys: Record<string, string[][]> = {
    event_assignments: [['id'], ['event_id', 'assignee_user_id', 'role']],
    event_work_items: [['event_id']],
    notification_queue: [['idempotency_key']],
  }

  constructor(tables: FakeTables = {}, users: FakeUser[] = []) {
    this.tables = tables
    this.users = users
  }

  rows(table: string) {
    this.tables[table] ??= []
    return this.tables[table]
  }

  generatesIds(table: string) {
    return table !== 'event_work_items' && table !== 'user_settings'
  }

  from(table: string) {
    return new Query(this, table)
  }

  async rpc(name: string, args: Record<string, any>) {
    if (name === 'get_supabase_user_id_by_email') {
      const email = String(args.p_email ?? '').trim().toLowerCase()
      return { data: this.users.find(user => user.email.toLowerCase() === email)?.id ?? null, error: null }
    }
    return { data: null, error: { message: `unknown rpc ${name}` } }
  }

  auth = {
    admin: {
      getUserById: async (id: string) => {
        const user = this.users.find(candidate => candidate.id === id)
        return {
          data: { user: user ? { id: user.id, email: user.email, user_metadata: user.name ? { full_name: user.name } : {} } : null },
          error: null,
        }
      },
    },
  }

  notifications(userId?: string) {
    return this.rows('notification_queue').filter(row => !userId || row.user_id === userId)
  }
}
