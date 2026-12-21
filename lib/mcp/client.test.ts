import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  McpConnection,
  ToolNotAllowedError,
  createMcpClientFromConnection,
  sanitizeToolResult,
} from './client'
import { asRedactionPolicy } from '@/lib/privacy/dataScope'

function makeTransport() {
  return {
    connect: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    listTools: vi.fn(async () => ({
      tools: [
        { name: 'calendar.create_event', description: 'Create event' },
        { name: 'gmail.send_email', description: 'Send email' },
      ],
    })),
    callTool: vi.fn(async () => ({
      content: [
        { type: 'text', text: 'created' },
        { type: 'image', data: 'base64', mimeType: 'image/png' },
      ],
      _meta: { secret: 'strip-me' },
    })),
  }
}

describe('McpConnection', () => {
  let transport: ReturnType<typeof makeTransport>

  beforeEach(() => {
    transport = makeTransport()
  })

  it('filters listed tools through the allowlist', async () => {
    const connection = new McpConnection({
      transport,
      allowedTools: ['calendar.create_event'],
    })

    await connection.connect()
    const tools = await connection.listTools()

    expect(transport.connect).toHaveBeenCalled()
    expect(tools).toEqual([{ name: 'calendar.create_event', description: 'Create event' }])
  })

  it('enforces the allowlist before dispatching tool calls', async () => {
    const connection = new McpConnection({
      transport,
      allowedTools: ['calendar.create_event'],
    })

    await expect(connection.callTool('gmail.send_email', {})).rejects.toBeInstanceOf(ToolNotAllowedError)
    expect(transport.callTool).not.toHaveBeenCalled()
  })

  it('dispatches allowed tools and sanitizes results', async () => {
    const connection = new McpConnection({
      transport,
      allowedTools: ['calendar.create_event'],
    })

    const result = await connection.callTool('calendar.create_event', { title: 'Lab' })

    expect(transport.callTool).toHaveBeenCalledWith('calendar.create_event', { title: 'Lab' })
    expect(result).toEqual({ content: [{ type: 'text', text: 'created' }] })
  })

  it('honors a custom resultRedaction policy in place of the default sanitizer', async () => {
    const customRedaction = asRedactionPolicy(() => ({ content: [{ type: 'text', text: 'REDACTED' }] }))
    const connection = new McpConnection({
      transport,
      allowedTools: ['calendar.create_event'],
      resultRedaction: customRedaction,
    })

    const result = await connection.callTool('calendar.create_event', { title: 'Lab' })
    expect(result).toEqual({ content: [{ type: 'text', text: 'REDACTED' }] })
  })

  it('discovers remote tool metadata without changing call enforcement', async () => {
    const connection = new McpConnection({ transport, allowedTools: ['calendar.create_event'] })

    await expect(connection.listAvailableTools()).resolves.toHaveLength(2)
    await expect(connection.listTools()).resolves.toEqual([
      { name: 'calendar.create_event', description: 'Create event' },
    ])
  })

  it('sends bearer authorization through the HTTP transport', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
      jsonrpc: '2.0', id: 1, result: { tools: [] },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const connection = createMcpClientFromConnection({
      id: 'conn-1', user_id: 'user-1', name: 'Secure MCP',
      server_url: 'https://mcp.example.com', transport: 'streamable_http',
      auth_type: 'bearer', allowed_tools: [], status: 'active', last_connected_at: null,
    }, { bearerToken: 'secret-token' })

    await connection.listAvailableTools()
    expect(fetchMock).toHaveBeenCalledWith('https://mcp.example.com', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer secret-token' }),
    }))
    fetchMock.mockRestore()
  })
})

describe('sanitizeToolResult', () => {
  it('strips non-text content and caps text size', () => {
    const result = sanitizeToolResult({
      content: [
        { type: 'text', text: 'abcdef' },
        { type: 'resource', resource: { uri: 'file:///secret' } },
      ],
      structuredContent: { ok: true },
      _meta: { token: 'secret' },
    }, { maxTextBytes: 4 })

    expect(result).toEqual({
      content: [{ type: 'text', text: 'abcd', truncated: true }],
      structuredContent: { ok: true },
    })
  })
})
