// Evaluate the subset of PostgREST used by the assistant. Unsupported calls
// must fail loudly. Mutations apply only after all predicates have run.
type Row = Record<string, any>
export function rowQuery(source: Row[]) {
  let rows = source.slice()
  const order: Array<[string, number]> = []
  let start = 0, end = Infinity
  let patch: Row | undefined
  function result() {
    rows.sort((a, b) => {
      for (const [key, sign] of order) {
        if (a[key] !== b[key]) return a[key] < b[key] ? -sign : sign
      }
      return 0
    })
    const data = rows.slice(start, end)
    if (patch) for (const row of data) Object.assign(row, patch)
    return { data, error: null }
  }
  const query = {
    select(_columns?: string) { return query },
    update(values: Row) { patch = values; return query },
    eq(k: string, v: unknown) { rows = rows.filter(r => r[k] === v); return query },
    neq(k: string, v: unknown) { rows = rows.filter(r => r[k] != null && r[k] !== v); return query },
    in(k: string, vs: unknown[]) { rows = rows.filter(r => vs.includes(r[k])); return query },
    lt(k: string, v: string) { rows = rows.filter(r => r[k] < v); return query },
    gt(k: string, v: string) { rows = rows.filter(r => r[k] > v); return query },
    lte(k: string, v: string) { rows = rows.filter(r => r[k] <= v); return query },
    gte(k: string, v: string) { rows = rows.filter(r => r[k] >= v); return query },
    or(filter: string) {
      if (filter === 'status.is.null,status.not.in.(canceled,cancelled)') {
        rows = rows.filter(r => !['canceled', 'cancelled'].includes(r.status))
      } else if (filter === 'all_day.is.null,all_day.eq.false') {
        rows = rows.filter(r => r.all_day == null || r.all_day === false)
      } else if (filter.split(',').every(term => /^title\.ilike\.[a-z0-9%]+$/.test(term))) {
        const patterns = filter.split(',').map(term => new RegExp('^' + term.slice(12).replaceAll('%', '.*') + '$', 'i'))
        rows = rows.filter(r => patterns.some(pattern => pattern.test(r.title)))
      } else throw new Error('Unsupported test filter ' + filter)
      return query
    },
    order(k: string, { ascending = true } = {}) { order.push([k, ascending ? 1 : -1]); return query },
    limit(n: number) { end = start + n; return query },
    range(from: number, to: number) { start = from; end = to + 1; return query },
    then<TResult1 = ReturnType<typeof result>, TResult2 = never>(
      ok?: ((value: ReturnType<typeof result>) => TResult1 | PromiseLike<TResult1>) | null,
      fail?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) { return Promise.resolve(result()).then(ok, fail) },
  }
  return query
}
