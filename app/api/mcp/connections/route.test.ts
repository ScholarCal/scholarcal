import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: vi.fn() }
const mockListConnections = vi.fn()
const mockCreateConnection = vi.fn()
const mockStoreSecret = vi.fn()
const mockDeleteSecret = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockSupabase }))
vi.mock('@/lib/mcp/secrets', () => ({
  storeMcpBearerSecret: (...args: unknown[]) => mockStoreSecret(...args),
  deleteMcpSecret: (...args: unknown[]) => mockDeleteSecret(...args),
}))

vi.mock('@/lib/mcp/connections', () => ({
  listMcpConnections: (...args: unknown[]) => mockListConnections(...args),
  createMcpConnection: (...args: unknown[]) => mockCreateConnection(...args),
}))

import { GET, POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockStoreSecret.mockResolvedValue('secret-1')
  mockDeleteSecret.mockResolvedValue(undefined)
})

describe('/api/mcp/connections', () => {
  it('requires session auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })

    const res = await GET(new Request('http://localhost/api/mcp/connections'))

    expect(res.status).toBe(401)
  })

  it('lists current user MCP connections', async () => {
    mockListConnections.mockResolvedValue([{ id: 'conn-1', name: 'Calendar MCP' }])

    const res = await GET(new Request('http://localhost/api/mcp/connections'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockListConnections).toHaveBeenCalledWith(mockSupabase, 'user-1')
    expect(body.connections).toEqual([{ id: 'conn-1', name: 'Calendar MCP' }])
  })

  it('creates an MCP connection from a valid body', async () => {
    mockCreateConnection.mockResolvedValue({ id: 'conn-1', name: 'Calendar MCP' })

    const res = await POST(new Request('http://localhost/api/mcp/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Calendar MCP',
        server_url: 'https://mcp.example.com',
        allowed_tools: ['calendar.create_event'],
      }),
    }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(mockCreateConnection).toHaveBeenCalledWith(mockSupabase, 'user-1', expect.objectContaining({
      name: 'Calendar MCP',
    }))
    expect(body.connection.id).toBe('conn-1')
  })

  it('rejects invalid create bodies', async () => {
    const res = await POST(new Request('http://localhost/api/mcp/connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    }))

    expect(res.status).toBe(400)
  })

  it('stores bearer tokens separately and never passes the raw token to the connection row', async () => {
    mockCreateConnection.mockResolvedValue({ id: 'conn-1', name: 'Slack MCP', auth_type: 'bearer' })
    const res = await POST(new Request('http://localhost/api/mcp/connections', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Slack MCP', server_url: 'https://mcp.example.com', auth_type: 'bearer', bearer_token: 'top-secret' }),
    }))
    expect(res.status).toBe(201)
    expect(mockStoreSecret).toHaveBeenCalledWith(mockSupabase, 'user-1', 'top-secret')
    expect(mockCreateConnection).toHaveBeenCalledWith(mockSupabase, 'user-1', expect.objectContaining({ auth_secret_id: 'secret-1' }))
    expect(mockCreateConnection.mock.calls.at(-1)?.[2]).not.toHaveProperty('bearer_token')
  })
})
