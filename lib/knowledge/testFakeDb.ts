import { randomUUID } from 'node:crypto'

/**
 * In-memory stand-in for the slice of the supabase-js query builder the
 * knowledge index uses, so indexer/source tests exercise real filtering,
 * upsert-on-conflict and delete semantics instead of call-shape mocks.
 * The queue-claim and apply RPCs mirror their SQL in
 * supabase/migrations/20261118130000_knowledge_chunks_vector_search.sql
 * (behaviour checked for real in supabase/tests/knowledge_index.sql).
 * Test-only.
 */

type Row = Record<string, any>
type Predicate = (row: Row) => boolean

function read(row: Row, column: string): unknown {
  if (column.includes('->>')) {
    const [base, key] = column.split('->>')
    const value = row[base]?.[key]
    return value === undefined || value === null ? null : String(value)
  }
  return row[column]
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  return String(a) < String(b) ? -1 : 1
}

export class FakeDb {
  tables: Record<string, Row[]> = {}
  calls: Array<{ table: string; op: string; filters: string[]; payload?: unknown }> = []
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
  rpcResults: Record<string, unknown[]> = {}
  failOn: { table: string; op: string; message: string } | null = null
  /** Like PostgREST `max_rows`: no select returns more rows than this. */
  maxRows: number | null = null

  constructor(seed: Record<string, Row[]> = {}) {
    for (const [table, rows] of Object.entries(seed)) this.tables[table] = rows.map((row) => ({ ...row }))
  }

  rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }

  from(table: string) {
    return new FakeQuery(this, table)
  }

  /** Database clock for the queue RPCs; tests may move it. */
  now: () => Date = () => new Date()
  leaseSeconds = 300

  async rpc(fn: string, args: Record<string, any>) {
    this.rpcCalls.push({ fn, args })
    if (this.failOn && this.failOn.table === 'rpc' && this.failOn.op === fn) {
      return { data: null, error: { message: this.failOn.message } }
    }
    if (fn in this.rpcResults) return { data: this.rpcResults[fn], error: null }
    switch (fn) {
      case 'knowledge_claim_queue': return { data: this.claimQueue(args), error: null }
      case 'knowledge_claim_sources': return { data: this.claimSources(args), error: null }
      case 'knowledge_apply_source': return { data: this.applySource(args), error: null }
      default: return { data: [], error: null }
    }
  }

  private queueRow(userId: string, sourceType: string, sourceId: string) {
    return this.rows('knowledge_index_queue')
      .find((row) => row.user_id === userId && row.source_type === sourceType && row.source_id === sourceId)
  }

  private claimQueue({ p_user_id, p_limit, p_lease_seconds }: Record<string, any>) {
    const now = this.now().getTime()
    const lease = Math.max(Number(p_lease_seconds ?? this.leaseSeconds), 1) * 1000
    const due = this.rows('knowledge_index_queue')
      .filter((row) => (!p_user_id || row.user_id === p_user_id)
        && (!row.next_attempt_at || new Date(row.next_attempt_at).getTime() <= now)
        && (!row.claimed_at || new Date(row.claimed_at).getTime() < now - lease))
      .sort((a, b) => compare(a.next_attempt_at ?? '', b.next_attempt_at ?? '') || compare(a.enqueued_at, b.enqueued_at))
      .slice(0, Math.min(Math.max(Number(p_limit ?? 50), 1), 500))
    return due.map((row) => {
      row.claim_token = randomUUID()
      row.claimed_at = new Date(now).toISOString()
      return { user_id: row.user_id, source_type: row.source_type, source_id: row.source_id, claim_token: row.claim_token, attempts: row.attempts ?? 0 }
    })
  }

  private claimSources({ p_user_id, p_source_type, p_source_ids }: Record<string, any>) {
    const now = this.now().toISOString()
    return [...new Set(p_source_ids as string[])].map((sourceId) => {
      let row = this.queueRow(p_user_id, p_source_type, sourceId)
      if (!row) {
        row = { user_id: p_user_id, source_type: p_source_type, source_id: sourceId, enqueued_at: now, attempts: 0, last_error: null, next_attempt_at: now }
        this.rows('knowledge_index_queue').push(row)
      }
      row.claim_token = randomUUID()
      row.claimed_at = now
      return { source_id: sourceId, claim_token: row.claim_token }
    })
  }

  private applySource({ p_user_id, p_source_type, p_source_id, p_claim_token, p_chunk_count, p_chunks }: Record<string, any>) {
    const entry = this.queueRow(p_user_id, p_source_type, p_source_id)
    if (!p_claim_token || !entry || entry.claim_token !== p_claim_token) return false
    const count = Math.max(Number(p_chunk_count ?? 0), 0)
    const sameSource = (row: Row) => row.user_id === p_user_id && row.source_type === p_source_type && row.source_id === p_source_id
    this.tables.knowledge_chunks = this.rows('knowledge_chunks').filter((row) => !(sameSource(row) && row.chunk_index >= count))
    const now = this.now().toISOString()
    for (const chunk of (p_chunks ?? []) as Row[]) {
      if (chunk.chunk_index < 0 || chunk.chunk_index >= count) continue
      const embedding = Array.isArray(chunk.embedding) ? `[${chunk.embedding.join(',')}]` : null
      const existing = this.rows('knowledge_chunks').find((row) => sameSource(row) && row.chunk_index === chunk.chunk_index)
      const keep = existing && existing.content_hash === chunk.content_hash
      const fields = {
        content: chunk.content,
        content_hash: chunk.content_hash,
        metadata: chunk.metadata ?? {},
        occurred_at: chunk.occurred_at ?? null,
        embedding: embedding ?? (keep ? existing!.embedding : null),
        embedded_at: embedding ? now : keep ? existing!.embedded_at : null,
        updated_at: now,
      }
      if (existing) Object.assign(existing, fields)
      else this.rows('knowledge_chunks').push({ id: randomUUID(), user_id: p_user_id, source_type: p_source_type, source_id: p_source_id, chunk_index: chunk.chunk_index, ...fields })
    }
    this.tables.knowledge_index_queue = this.rows('knowledge_index_queue').filter((row) => row !== entry)
    return true
  }
}

class FakeQuery implements PromiseLike<any> {
  private op: 'select' | 'upsert' | 'update' | 'delete' | 'insert' = 'select'
  private ignoreDuplicates = false
  private predicates: Predicate[] = []
  private filterLog: string[] = []
  private orders: Array<{ column: string; ascending: boolean }> = []
  private window: { from: number; to: number } | null = null
  private max: number | null = null
  private payload: any = null
  private onConflict: string[] = []
  private headCount = false
  private single = false

  constructor(private readonly db: FakeDb, private readonly table: string) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (this.op === 'select') this.headCount = Boolean(options?.head)
    return this
  }
  upsert(payload: any, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert'
    this.payload = Array.isArray(payload) ? payload : [payload]
    this.onConflict = (options?.onConflict ?? 'id').split(',')
    this.ignoreDuplicates = options?.ignoreDuplicates === true
    return this
  }
  insert(payload: any) {
    this.op = 'insert'
    this.payload = Array.isArray(payload) ? payload : [payload]
    return this
  }
  update(payload: any) {
    this.op = 'update'
    this.payload = payload
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  private where(label: string, predicate: Predicate) {
    this.filterLog.push(label)
    this.predicates.push(predicate)
    return this
  }
  eq(column: string, value: unknown) {
    return this.where(`eq:${column}=${value}`, (row) => read(row, column) === value)
  }
  in(column: string, values: unknown[]) {
    return this.where(`in:${column}`, (row) => values.includes(read(row, column)))
  }
  is(column: string, value: null) {
    return this.where(`is:${column}`, (row) => (read(row, column) ?? null) === value)
  }
  not(column: string, operator: string, value: string) {
    if (operator !== 'in') throw new Error(`FakeDb: unsupported not.${operator}`)
    const values = value.replace(/^\(|\)$/g, '').split(',')
    return this.where(`not:${column}`, (row) => !values.includes(String(read(row, column))))
  }
  lt(column: string, value: number | string) {
    return this.where(`lt:${column}`, (row) => compare(read(row, column), value) < 0)
  }
  gt(column: string, value: number) {
    return this.where(`gt:${column}`, (row) => Number(read(row, column)) > value)
  }
  gte(column: string, value: number | string) {
    return this.where(`gte:${column}`, (row) => typeof value === 'number'
      ? Number(read(row, column)) >= value
      : new Date(String(read(row, column))).getTime() >= new Date(value).getTime())
  }
  lte(column: string, value: string) {
    return this.where(`lte:${column}`, (row) => new Date(String(read(row, column))).getTime() <= new Date(value).getTime())
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.orders.push({ column, ascending: options?.ascending ?? true })
    return this
  }
  range(from: number, to: number) {
    this.window = { from, to }
    return this
  }
  limit(count: number) {
    this.max = count
    return this
  }
  maybeSingle() {
    this.single = true
    return this
  }

  private matches(row: Row) {
    return this.predicates.every((predicate) => predicate(row))
  }

  private execute() {
    const rows = this.db.rows(this.table)
    this.db.calls.push({ table: this.table, op: this.op, filters: this.filterLog, payload: this.payload })
    if (this.db.failOn && this.db.failOn.table === this.table && this.db.failOn.op === this.op) {
      return { data: null, error: { message: this.db.failOn.message }, count: null }
    }
    if (this.op === 'upsert' || this.op === 'insert') {
      for (const incoming of this.payload as Row[]) {
        const existing = this.op === 'upsert'
          ? rows.find((row) => this.onConflict.every((key) => row[key] === incoming[key]))
          : undefined
        if (existing) { if (!this.ignoreDuplicates) Object.assign(existing, incoming) }
        else rows.push({ ...incoming })
      }
      return { data: null, error: null, count: null }
    }
    if (this.op === 'update') {
      for (const row of rows) if (this.matches(row)) Object.assign(row, this.payload)
      return { data: null, error: null, count: null }
    }
    if (this.op === 'delete') {
      this.db.tables[this.table] = rows.filter((row) => !this.matches(row))
      return { data: null, error: null, count: null }
    }
    let result = rows.filter((row) => this.matches(row))
    if (this.headCount) return { data: null, error: null, count: result.length }
    for (const { column, ascending } of [...this.orders].reverse()) {
      result = [...result].sort((a, b) => (ascending ? 1 : -1) * compare(read(a, column), read(b, column)))
    }
    if (this.window) result = result.slice(this.window.from, this.window.to + 1)
    if (this.max !== null) result = result.slice(0, this.max)
    if (this.db.maxRows !== null) result = result.slice(0, this.db.maxRows)
    const data = result.map((row) => ({ ...row }))
    if (this.single) return { data: data[0] ?? null, error: null, count: null }
    return { data, error: null, count: data.length }
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.execute()).then(onfulfilled, onrejected)
  }
}

/** Deterministic fake embedder: records batches, returns a 3-dim vector per input. */
export class FakeEmbedder {
  readonly model = 'fake'
  batches: string[][] = []
  async embed(texts: string[]): Promise<number[][]> {
    for (let i = 0; i < texts.length; i += 100) this.batches.push(texts.slice(i, i + 100))
    return texts.map((text) => [text.length, 1, 0])
  }
  get calls(): number {
    return this.batches.length
  }
  get inputs(): string[] {
    return this.batches.flat()
  }
}
