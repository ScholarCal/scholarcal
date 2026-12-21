import { describe, expect, it, vi } from 'vitest'
import {
  createMcpConnection,
  deleteMcpConnection,
  getMcpConnection,
  listMcpConnections,
  updateMcpConnection,
} from './connections'

function makeSingleChain(result: unknown) {
  const chain: Record<string, unknown> = {}
  chain.select = vi.fn(() => chain)
  chain.eq = vi.fn(() => chain)
  chain.single = vi.fn(async () => result)
  return chain as any
}

describe('MCP connections CRUD', () => {
  it('creates a connection scoped to the current user and strips secret ids from the returned shape', async () => {
    const inserted = {
      id: 'conn-1',
      user_id: 'user-1',
      name: 'Calendar MCP',
      server_url: 'https://mcp.example.com',
      transport: 'streamable_http',
      auth_type: 'bearer',
      auth_secret_id: 'secret-1',
      allowed_tools: ['calendar.create_event'],
      status: 'active',
      last_connected_at: null,
      created_at: '2026-07-10T00:00:00Z',
      updated_at: '2026-07-10T00:00:00Z',
    }
    const insert = vi.fn(() => makeSingleChain({ data: inserted, error: null }))
    const db = { from: vi.fn(() => ({ insert })) } as any

    const result = await createMcpConnection(db, 'user-1', {
      name: 'Calendar MCP',
      server_url: 'https://mcp.example.com',
      allowed_tools: ['calendar.create_event'],
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-1' }))
    expect(result).not.toHaveProperty('auth_secret_id')
    expect(result.name).toBe('Calendar MCP')
  })

  it('lists only the current user connections', async () => {
    const rows = [
      { id: 'conn-1', user_id: 'user-1', name: 'A', server_url: 'https://a.example.com', transport: 'streamable_http', auth_type: 'none', auth_secret_id: null, allowed_tools: ['*'], status: 'active', last_connected_at: null },
    ]
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => ({ data: rows, error: null })),
    }
    const db = { from: vi.fn(() => chain) } as any

    const result = await listMcpConnections(db, 'user-1')

    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(result[0]).not.toHaveProperty('auth_secret_id')
  })

  it('gets, updates, and deletes by id within the current user scope', async () => {
    const row = { id: 'conn-1', user_id: 'user-1', name: 'A', server_url: 'https://a.example.com', transport: 'streamable_http', auth_type: 'none', auth_secret_id: null, allowed_tools: ['*'], status: 'active', last_connected_at: null }
    const getChain = makeSingleChain({ data: row, error: null })
    const updateChain = {
      update: vi.fn(() => makeSingleChain({ data: { ...row, name: 'B' }, error: null })),
    }
    const deleteChain: any = {
      delete: vi.fn(() => deleteChain),
      eq: vi.fn(() => deleteChain),
      then: (resolve: any) => Promise.resolve({ error: null }).then(resolve),
    }
    const db = {
      from: vi.fn((table: string) => {
        expect(table).toBe('mcp_connections')
        if (db.from.mock.calls.length === 1) return getChain
        if (db.from.mock.calls.length === 2) return updateChain
        return deleteChain
      }),
    } as any

    await expect(getMcpConnection(db, 'user-1', 'conn-1')).resolves.toMatchObject({ id: 'conn-1' })
    await expect(updateMcpConnection(db, 'user-1', 'conn-1', { name: 'B' })).resolves.toMatchObject({ name: 'B' })
    await expect(deleteMcpConnection(db, 'user-1', 'conn-1')).resolves.toBeUndefined()
  })
})
