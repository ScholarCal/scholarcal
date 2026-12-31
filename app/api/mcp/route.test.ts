import { beforeEach, describe, expect, it, vi } from 'vitest'

const validateKey = vi.hoisted(() => vi.fn())
const admin = vi.hoisted(() => ({ from: vi.fn() }))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }))
vi.mock('@/lib/auth/apiKey', () => ({ validateApiKeyFromHeader: validateKey }))

import { OPTIONS, POST } from './route'

const initializeBody = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test-client', version: '1.0.0' },
  },
}

function mcpRequest(authorization = 'Bearer sc-test') {
  return new Request('https://scholarcal.com/api/mcp', {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(initializeBody),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  validateKey.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read', 'agent:write'] })
})

describe('/api/mcp', () => {
  it('rejects invalid keys before parsing MCP input', async () => {
    validateKey.mockResolvedValue(null)
    const response = await POST(mcpRequest('Bearer sc-invalid'))
    expect(response.status).toBe(401)
  })

  it('requires an agent scope', async () => {
    validateKey.mockResolvedValue({ userId: 'user-1', scopes: ['billing:read'] })
    const response = await POST(mcpRequest())
    expect(response.status).toBe(403)
  })

  it('serves a stateless Streamable HTTP initialize response', async () => {
    const response = await POST(mcpRequest())
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    const payload = await response.json()
    expect(payload).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { serverInfo: { name: '@scholarcal/mcp', version: '1.0.0' } },
    })
  })

  it('answers CORS preflight without authentication', async () => {
    const response = await OPTIONS()
    expect(response.status).toBe(204)
    expect(validateKey).not.toHaveBeenCalled()
  })
})

it('preserves legacy 401s until discovery is enabled',async()=>{
 try{
 validateKey.mockResolvedValue(null)
 vi.stubEnv('MCP_OAUTH_ENABLED','false')
 const legacy=await POST(mcpRequest('Bearer sc-invalid'))
 expect(legacy.headers.get('www-authenticate')).toBeNull()
 vi.stubEnv('MCP_OAUTH_ENABLED','true')
 const current=await POST(mcpRequest('Bearer sc-invalid'))
 expect(current.headers.get('www-authenticate')).toContain('oauth-protected-resource/api/mcp')
 expect(await current.text()).toEqual(await legacy.text())
 }finally{vi.unstubAllEnvs()}
})
