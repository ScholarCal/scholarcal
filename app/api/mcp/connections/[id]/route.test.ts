import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: vi.fn() }
const mockGetConnection = vi.fn()
const mockUpdateConnection = vi.fn()
const mockDeleteConnection = vi.fn()
const mockGetSecretId = vi.fn()
const mockDeleteSecret = vi.fn()
const mockStoreSecret = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockSupabase }))
vi.mock('@/lib/mcp/secrets', () => ({
  getMcpConnectionSecretId: (...args: unknown[]) => mockGetSecretId(...args),
  deleteMcpSecret: (...args: unknown[]) => mockDeleteSecret(...args),
  storeMcpBearerSecret: (...args: unknown[]) => mockStoreSecret(...args),
}))

vi.mock('@/lib/mcp/connections', () => ({
  getMcpConnection: (...args: unknown[]) => mockGetConnection(...args),
  updateMcpConnection: (...args: unknown[]) => mockUpdateConnection(...args),
  deleteMcpConnection: (...args: unknown[]) => mockDeleteConnection(...args),
}))

import { DELETE, GET, PATCH } from './route'

const context = { params: Promise.resolve({ id: 'conn-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockGetSecretId.mockResolvedValue(null)
  mockDeleteSecret.mockResolvedValue(undefined)
})

describe('/api/mcp/connections/[id]', () => {
  it('requires session auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })

    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1'), context)

    expect(res.status).toBe(401)
  })

  it('returns a single connection', async () => {
    mockGetConnection.mockResolvedValue({ id: 'conn-1', name: 'Calendar MCP' })

    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1'), context)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockGetConnection).toHaveBeenCalledWith(mockSupabase, 'user-1', 'conn-1')
    expect(body.connection.id).toBe('conn-1')
  })

  it('returns 404 when the connection is missing', async () => {
    mockGetConnection.mockResolvedValue(null)

    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1'), context)

    expect(res.status).toBe(404)
  })

  it('updates a connection', async () => {
    mockUpdateConnection.mockResolvedValue({ id: 'conn-1', name: 'Updated MCP' })

    const res = await PATCH(new Request('http://localhost/api/mcp/connections/conn-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Updated MCP' }),
    }), context)

    expect(res.status).toBe(200)
    expect(mockUpdateConnection).toHaveBeenCalledWith(mockSupabase, 'user-1', 'conn-1', { name: 'Updated MCP' })
  })

  it('deletes a connection', async () => {
    mockDeleteConnection.mockResolvedValue(undefined)

    const res = await DELETE(new Request('http://localhost/api/mcp/connections/conn-1', {
      method: 'DELETE',
    }), context)

    expect(res.status).toBe(204)
    expect(mockDeleteConnection).toHaveBeenCalledWith(mockSupabase, 'user-1', 'conn-1')
    expect(mockDeleteSecret).toHaveBeenCalledWith(mockSupabase, 'user-1', null)
  })
})
