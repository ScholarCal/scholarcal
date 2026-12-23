/**
 * In-memory Supabase stand-in for organization tests. Filters (eq, neq, in,
 * is, not-is-null, ilike) are APPLIED to the stored rows, so a missing
 * user/organization filter in the code under test shows up as a leaked row
 * instead of being hidden by a canned response.
 */

type Row = Record<string, any>
type Filter = (row: Row) => boolean

const UNIQUE_KEYS: Record<string, string[][]> = {
  organization_members: [['organization_id', 'user_id']],
  shared_calendar_members: [['calendar_id', 'user_id']],
  notification_queue: [['idempotency_key']],
  organizations: [['id']],
  shared_calendars: [['id']],
}

export type FakeUser = { id: string; email: string; name?: string }

let counter = 0
function uuid(): string {
  counter += 1
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`
}

function likeToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

export class FakeDb {
  tables: Record<string, Row[]> = {}
  users: FakeUser[] = []
  failInsert: Record<string, string> = {}
  calls: Array<{ table: string; op: string; filters: string[] }> = []

  constructor(seed: Record<string, Row[]> = {}, users: FakeUser[] = []) {
    for (const [table, rows] of Object.entries(seed)) this.tables[table] = rows.map(row => ({ ...row }))
    this.users = users
  }

  rows(table: string): Row[] {
    if (!this.tables[table]) this.tables[table] = []
    return this.tables[table]
  }

  from(table: string) {
    return new FakeQuery(this, table)
  }

  async rpc(name: string, args: Record<string, any>): Promise<{ data: any; error: any }> {
    if (name === 'get_supabase_user_id_by_email') {
      const email = String(args.p_email ?? '').trim().toLowerCase()
      return { data: this.users.find(user => user.email.toLowerCase() === email)?.id ?? null, error: null }
    }
    if (name === 'create_shared_calendar') {
      return { data: null, error: { message: 'create_shared_calendar needs a session in this fake' } }
    }
    return { data: null, error: { message: `unknown rpc ${name}` } }
  }

  auth = {
    admin: {
      getUserById: async (id: string) => {
        const user = this.users.find(candidate => candidate.id === id)
        if (!user) return { data: { user: null }, error: { message: 'User not found' } }
        return {
          data: { user: { id: user.id, email: user.email, user_metadata: user.name ? { full_name: user.name } : {} } },
          error: null,
        }
      },
    },
  }

  // Mirror the migration trigger only for rows selected by the real query filters.
  syncInvite(row: Row) {
    if (!row.invitee_id) return
    const rows = this.rows('organization_members')
    const pending = rows.find(m => m.organization_id === row.organization_id && m.user_id === row.invitee_id && !m.accepted_at)
    if (row.revoked_at) {
      if (pending) rows.splice(rows.indexOf(pending), 1)
      return
    }
    const member = { organization_id: row.organization_id, user_id: row.invitee_id, role: row.role,
      invited_by: row.invited_by, invited_at: row.created_at, accepted_at: row.accepted_at ?? null }
    if (pending) Object.assign(pending, member)
    else rows.push(member)
  }

  insertRows(table: string, rows: Row[], options: { onConflict?: string; ignoreDuplicates?: boolean; upsert?: boolean } = {}) {
    if (this.failInsert[table]) return { data: null, error: { message: this.failInsert[table] } }
    const store = this.rows(table)
    const keys = options.onConflict ? [options.onConflict.split(',').map(key => key.trim())] : (UNIQUE_KEYS[table] ?? [])
    const written: Row[] = []
    for (const input of rows) {
      const row: Row = { ...input }
      if (row.id === undefined && table !== 'organization_members' && table !== 'notification_queue') row.id = uuid()
      if (table === 'notification_queue' && row.id === undefined) row.id = uuid()
      if (row.created_at === undefined) row.created_at = new Date().toISOString()
      const clash = store.find(existing => keys.some(key => key.every(column => row[column] !== undefined && existing[column] === row[column])))
      if (clash) {
        if (options.upsert) {
          if (!options.ignoreDuplicates) Object.assign(clash, input)
          written.push(clash)
          continue
        }
        return { data: null, error: { message: `duplicate key value violates unique constraint on ${table}`, code: '23505' } }
      }
      if (table === 'organization_invitations') {
        row.send_count = 0
        this.syncInvite(row)
      }
      store.push(row)
      written.push(row)
    }
    return { data: written, error: null }
  }
}

class FakeQuery implements PromiseLike<any> {
  private filters: Filter[] = []
  private filterLabels: string[] = []
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: Row[] = []
  private patch: Row = {}
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  private mode: 'many' | 'single' | 'maybeSingle' = 'many'
  private limitCount: number | null = null
  private orders: Array<{ column: string; ascending: boolean }> = []
  private countHead = false
  private returning = false

  constructor(private readonly db: FakeDb, private readonly table: string) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (options?.head) this.countHead = true
    if (this.op !== 'select') this.returning = true
    return this
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert'
    this.payload = Array.isArray(rows) ? rows : [rows]
    return this
  }
  upsert(rows: Row | Row[], options: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = 'upsert'
    this.payload = Array.isArray(rows) ? rows : [rows]
    this.upsertOptions = options
    return this
  }
  update(patch: Row) {
    this.op = 'update'
    this.patch = patch
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  private add(label: string, filter: Filter) {
    this.filters.push(filter)
    this.filterLabels.push(label)
    return this
  }
  eq(column: string, value: unknown) { return this.add(`eq:${column}`, row => row[column] === value) }
  neq(column: string, value: unknown) { return this.add(`neq:${column}`, row => row[column] !== value) }
  in(column: string, values: unknown[]) { return this.add(`in:${column}`, row => values.includes(row[column])) }
  is(column: string, value: null) { return this.add(`is:${column}`, row => (row[column] ?? null) === value) }
  not(column: string, operator: string, value: unknown) {
    if (operator === 'is' && value === null) return this.add(`not:${column}`, row => row[column] !== null && row[column] !== undefined)
    if (operator === 'eq') return this.add(`not:${column}`, row => row[column] !== value)
    throw new Error(`FakeDb: unsupported not(${operator})`)
  }
  ilike(column: string, pattern: string) {
    const regex = likeToRegex(pattern)
    return this.add(`ilike:${column}`, row => typeof row[column] === 'string' && regex.test(row[column]))
  }
  order(column: string, options: { ascending?: boolean } = {}) {
    this.orders.push({ column, ascending: options.ascending !== false })
    return this
  }
  limit(count: number) { this.limitCount = count; return this }
  single() { this.mode = 'single'; return this }
  maybeSingle() { this.mode = 'maybeSingle'; return this }

  private matching(): Row[] {
    return this.db.rows(this.table).filter(row => this.filters.every(filter => filter(row)))
  }

  private shape(rows: Row[] | null, error: unknown = null) {
    if (error) return { data: null, error, count: null }
    let out = (rows ?? []).map(row => ({ ...row }))
    for (const { column, ascending } of [...this.orders].reverse()) {
      out = out.sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (ascending ? 1 : -1))
    }
    if (this.limitCount !== null) out = out.slice(0, this.limitCount)
    if (this.countHead) return { data: null, error: null, count: out.length }
    if (this.mode === 'single') {
      return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } }
    }
    if (this.mode === 'maybeSingle') return { data: out[0] ?? null, error: null }
    return { data: out, error: null, count: out.length }
  }

  private execute() {
    this.db.calls.push({ table: this.table, op: this.op, filters: this.filterLabels })
    switch (this.op) {
      case 'select':
        return this.shape(this.matching())
      case 'insert':
      case 'upsert': {
        const result = this.db.insertRows(this.table, this.payload, this.op === 'upsert'
          ? { ...this.upsertOptions, upsert: true }
          : {})
        if (result.error) return { data: null, error: result.error }
        return this.returning || this.mode !== 'many' ? this.shape(result.data) : { data: null, error: null }
      }
      case 'update': {
        const rows = this.matching()
        for (const row of rows) {
          Object.assign(row, this.patch)
          if (this.table === 'organization_invitations' && !this.patch.last_sent_at) this.db.syncInvite(row)
        }
        return this.returning || this.mode !== 'many' ? this.shape(rows) : { data: null, error: null }
      }
      case 'delete': {
        const rows = this.matching()
        this.db.tables[this.table] = this.db.rows(this.table).filter(row => !rows.includes(row))
        return this.returning ? this.shape(rows) : { data: null, error: null }
      }
    }
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.execute()).then(onfulfilled, onrejected)
  }
}

export const USERS = {
  ethan: { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'ethan@example.com', name: 'Ethan' },
  fran: { id: 'aaaaaaaa-0000-4000-8000-000000000002', email: 'fran@example.com', name: 'Fran' },
  sam: { id: 'aaaaaaaa-0000-4000-8000-000000000003', email: 'sam@example.com', name: 'Sam' },
  mallory: { id: 'aaaaaaaa-0000-4000-8000-000000000004', email: 'mallory@example.com', name: 'Mallory' },
}

export function allUsers(): FakeUser[] {
  return Object.values(USERS)
}
