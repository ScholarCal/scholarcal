import { vi } from 'vitest'

/**
 * Minimal chainable Supabase stand-in for booking-link route tests. Each
 * table's rows are returned by maybeSingle/single or by awaiting the chain;
 * every select() column list and filter is recorded for assertions.
 */
export function makeBookingDb(tables: Record<string, any>, rpc: (name: string, args: any) => any) {
  const calls: Array<{ table: string; op: string; args: any[] }> = []
  const from = vi.fn((table: string) => {
    const result = () => {
      const value = typeof tables[table] === 'function' ? tables[table](calls.filter(c => c.table === table)) : tables[table]
      return { data: value ?? null, error: null }
    }
    const chain: any = {}
    for (const op of ['select', 'eq', 'neq', 'gte', 'order', 'insert', 'update', 'delete', 'upsert']) {
      chain[op] = vi.fn((...args: any[]) => { calls.push({ table, op, args }); return chain })
    }
    chain.maybeSingle = vi.fn(async () => result())
    chain.single = vi.fn(async () => result())
    chain.then = (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject)
    return chain
  })
  return { from, rpc: vi.fn(async (name: string, args: any) => rpc(name, args)), calls }
}
