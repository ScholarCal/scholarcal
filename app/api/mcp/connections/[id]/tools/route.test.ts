import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: vi.fn() }
const mockGetConnection = vi.fn()
const mockListTools = vi.fn()
const mockClose = vi.fn()
const mockCreateClient = vi.fn((..._args: unknown[]) => ({
  connect: vi.fn(async () => undefined),
  listAvailableTools: mockListTools,
  close: mockClose,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockSupabase }))
vi.mock('@/lib/mcp/secrets', () => ({ getMcpBearerToken: vi.fn(async () => undefined) }))

vi.mock('@/lib/mcp/connections', () => ({
  getMcpConnection: (...args: unknown[]) => mockGetConnection(...args),
}))

vi.mock('@/lib/mcp/client', () => ({
  createMcpClientFromConnection: (...args: unknown[]) => mockCreateClient(...args),
}))

import { GET } from './route'

const context = { params: Promise.resolve({ id: 'conn-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockGetConnection.mockResolvedValue({
    id: 'conn-1',
    name: 'Calendar MCP',
    server_url: 'https://mcp.example.com',
    allowed_tools: ['calendar.create_event'],
  })
  mockListTools.mockResolvedValue([{ name: 'calendar.create_event' }])
})

describe('/api/mcp/connections/[id]/tools', () => {
  it('requires session auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })

    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1/tools'), context)

    expect(res.status).toBe(401)
  })

  it('returns 404 for missing connections', async () => {
    mockGetConnection.mockResolvedValueOnce(null)

    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1/tools'), context)

    expect(res.status).toBe(404)
  })

  it('lists allowlisted tools through the MCP client', async () => {
    const res = await GET(new Request('http://localhost/api/mcp/connections/conn-1/tools'), context)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockCreateClient).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-1' }), { bearerToken: undefined })
    expect(body.tools).toEqual([{ name: 'calendar.create_event', allowed: true }])
    expect(mockClose).toHaveBeenCalled()
  })
})
