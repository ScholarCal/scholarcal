import { describe, expect, it, vi } from 'vitest'
import { disconnectGoogle } from './googleDisconnect'
import type { GoogleAgentGrantRepository } from './googleMcp/agentGrant'

/** A tiny stand-in for the Supabase query builder that records each finished query. */
function fakeDb(tables: { integration: Record<string, string | null> | null; inboxIds: string[] }) {
  const log: Array<{ table: string; op: string; filters: Array<[string, string, unknown]>; patch?: unknown }> = []
  let inbox = [...tables.inboxIds]
  const from = (table: string) => {
    const entry = { table, op: 'select', filters: [] as Array<[string, string, unknown]>, patch: undefined as unknown, limit: Infinity }
    const builder: any = {
      select: () => builder,
      update: (patch: unknown) => { entry.op = 'update'; entry.patch = patch; return builder },
      delete: () => { entry.op = 'delete'; return builder },
      eq: (column: string, value: unknown) => { entry.filters.push(['eq', column, value]); return builder },
      in: (column: string, value: unknown) => { entry.filters.push(['in', column, value]); return builder },
      limit: (count: number) => { entry.limit = count; return builder },
      maybeSingle: async () => { log.push(entry); return { data: tables.integration, error: null } },
      then: (resolve: (value: unknown) => void) => {
        log.push(entry)
        if (table === 'inbox_messages' && entry.op === 'select') return resolve({ data: inbox.slice(0, entry.limit).map((id) => ({ id })), error: null })
        if (table === 'inbox_messages' && entry.op === 'delete') {
          const ids = entry.filters.find(([kind]) => kind === 'in')?.[2] as string[]
          inbox = inbox.filter((id) => !ids.includes(id))
        }
        return resolve({ data: null, error: null })
      },
    }
    return builder
  }
  return { db: { from }, log, remaining: () => inbox }
}

describe('disconnectGoogle', () => {
  it('revokes both grants at Google, clears tokens and deletes the synced inbox and its index', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `msg-${i}`)
    const { db, log, remaining } = fakeDb({ integration: { access_token: 'acc', refresh_token: 'ref' }, inboxIds: ids })
    const grants: GoogleAgentGrantRepository = {
      find: vi.fn(async () => ({ userId: 'u1', accessToken: 'agent-acc', refreshToken: 'agent-ref', tokenExpiresAt: null, scopes: [], status: 'active' as const })),
      save: vi.fn(),
      remove: vi.fn(async () => null),
    }
    const fetchImpl = vi.fn(async () => new Response('', { status: 200 })) as unknown as typeof fetch

    const result = await disconnectGoogle(db, 'u1', { fetchImpl, grants })

    expect(result).toEqual({ inboxMessagesDeleted: 250, revokedAtGoogle: true })
    expect(remaining()).toEqual([])
    const revoked = (fetchImpl as any).mock.calls.map(([, init]: [string, RequestInit]) => new URLSearchParams(String(init.body)).get('token'))
    expect(revoked).toEqual(['ref', 'agent-ref'])

    const patch = log.find((entry) => entry.table === 'calendar_integrations' && entry.op === 'update')
    expect(patch?.patch).toMatchObject({
      status: 'revoked', access_token: null, refresh_token: null,
      inbox_sync_cursor: null, last_inbox_sync_at: null,
    })

    const chunkDeletes = log.filter((entry) => entry.table === 'knowledge_chunks' && entry.op === 'delete')
    expect(chunkDeletes).toHaveLength(2)
    expect(chunkDeletes[0].filters).toEqual(expect.arrayContaining([['eq', 'user_id', 'u1'], ['eq', 'source_type', 'email']]))
    expect((chunkDeletes[0].filters.find(([kind]) => kind === 'in')?.[2] as string[])[0]).toBe('inbox:msg-0')

    // Every query is scoped to this user.
    for (const entry of log) expect(entry.filters).toContainEqual(['eq', 'user_id', 'u1'])
    // The index goes before the rows it points at.
    const firstChunk = log.findIndex((entry) => entry.table === 'knowledge_chunks')
    const firstRowDelete = log.findIndex((entry) => entry.table === 'inbox_messages' && entry.op === 'delete')
    expect(firstChunk).toBeLessThan(firstRowDelete)
  })

  it('retains credentials for a retry when Google fails to confirm revocation', async () => {
    const { db, log } = fakeDb({ integration: { refresh_token: 'ref' }, inboxIds: ['m1'] })
    const grants: GoogleAgentGrantRepository = {
      find: vi.fn(async () => ({ userId: 'u1', accessToken: 'agent-acc', refreshToken: 'agent-ref', tokenExpiresAt: null, scopes: [], status: 'active' as const })),
      save: vi.fn(),
      remove: vi.fn(async () => null),
    }
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(disconnectGoogle(db, 'u1', { fetchImpl, grants })).rejects.toThrow('Retry disconnecting Google')
    expect(grants.remove).not.toHaveBeenCalled()
    expect(log.map((entry) => entry.op)).toEqual(['select'])

    fetchImpl.mockResolvedValueOnce(Response.json({ error: 'invalid_token' }, { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    await expect(disconnectGoogle(db, 'u1', { fetchImpl, grants })).resolves.toMatchObject({ revokedAtGoogle: true })
    expect(grants.remove).toHaveBeenCalledWith('u1')
  })

  it('still clears everything when there was no agent grant and no stored token', async () => {
    const { db } = fakeDb({ integration: null, inboxIds: [] })
    const grants: GoogleAgentGrantRepository = { find: vi.fn(async () => null), save: vi.fn(), remove: vi.fn(async () => null) }
    const fetchImpl = vi.fn() as unknown as typeof fetch
    await expect(disconnectGoogle(db, 'u1', { fetchImpl, grants })).resolves.toEqual({ inboxMessagesDeleted: 0, revokedAtGoogle: false })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
