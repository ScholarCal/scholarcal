import { describe, expect, it, vi } from 'vitest'
import { GoogleMcpError, GoogleMcpToolError, GoogleMcpTransport, parseSseMessages, toolResultValue } from './transport'

type Call = { headers: Record<string, string>; body: any }

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
}

function recordingFetch(answer: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const call = { headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    return answer(call, calls.length - 1)
  })
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch }
}

const toolResult = (id: number, value: unknown) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } })

describe('parseSseMessages', () => {
  it('reads JSON-RPC messages out of an event stream and skips keep-alives', () => {
    const body = ': ping\n\nevent: message\ndata: {"jsonrpc":"2.0","id":1,\ndata: "result":{"ok":true}}\n\ndata: not json\n\n'
    expect(parseSseMessages(body)).toEqual([{ jsonrpc: '2.0', id: 1, result: { ok: true } }])
  })
})

describe('toolResultValue', () => {
  it('prefers structured content, then parses JSON text', () => {
    expect(toolResultValue('t', { structuredContent: { a: 1 }, content: [{ type: 'text', text: '{"a":2}' }] })).toEqual({ a: 1 })
    expect(toolResultValue('t', { content: [{ type: 'text', text: '{"a":2}' }] })).toEqual({ a: 2 })
    expect(toolResultValue('t', { content: [{ type: 'text', text: 'plain words' }] })).toEqual({ text: 'plain words' })
  })

  it('throws a tool error when the server reports isError', () => {
    expect(() => toolResultValue('create_event', { isError: true, content: [{ type: 'text', text: 'calendar not found' }] }))
      .toThrow(GoogleMcpToolError)
  })
})

describe('GoogleMcpTransport', () => {
  it('opens a session with initialize, keeps the session id and sends it on the call', async () => {
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.body.method === 'initialize') {
        return jsonResponse({ jsonrpc: '2.0', id: call.body.id, result: { protocolVersion: '2025-06-18' } }, { headers: { 'Mcp-Session-Id': 'sess-1' } })
      }
      if (call.body.method === 'notifications/initialized') return new Response(null, { status: 202 })
      return jsonResponse(toolResult(call.body.id, { events: [] }))
    })
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    await expect(transport.callTool('list_events', { calendarId: 'primary' })).resolves.toEqual({ events: [] })

    expect(calls.map((call) => call.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call'])
    expect(calls[2].headers['Mcp-Session-Id']).toBe('sess-1')
    expect(calls[2].headers['MCP-Protocol-Version']).toBe('2025-06-18')
    expect(calls[2].headers.Authorization).toBe('Bearer tok')
    expect(calls[2].body.params).toEqual({ name: 'list_events', arguments: { calendarId: 'primary' } })
  })

  it('treats a server without initialize as stateless and still makes the call', async () => {
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.body.method === 'initialize') return jsonResponse({ jsonrpc: '2.0', id: call.body.id, error: { code: -32601, message: 'Method not found' } })
      return jsonResponse(toolResult(call.body.id, { ok: true }))
    })
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    await expect(transport.callTool('get_event', {})).resolves.toEqual({ ok: true })
    expect(calls[1].headers['Mcp-Session-Id']).toBeUndefined()
  })

  it('reads an answer sent as an event stream', async () => {
    const { fetchImpl } = recordingFetch((call) => {
      if (call.body.method !== 'tools/call') return new Response(null, { status: 405 })
      return new Response(`data: ${JSON.stringify(toolResult(call.body.id, { id: 'evt-1' }))}\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    })
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    await expect(transport.callTool('create_event', {})).resolves.toEqual({ id: 'evt-1' })
  })

  it('refreshes the token once after a 401 and retries', async () => {
    const refresh = vi.fn(async () => 'new-tok')
    const { calls, fetchImpl } = recordingFetch((call) => {
      if (call.body.method !== 'tools/call') return new Response(null, { status: 405 })
      if (call.headers.Authorization === 'Bearer old-tok') return new Response('', { status: 401 })
      return jsonResponse(toolResult(call.body.id, { ok: true }))
    })
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'old-tok', refreshAccessToken: refresh, fetchImpl })
    await expect(transport.callTool('get_event', {})).resolves.toEqual({ ok: true })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(calls.at(-1)?.headers.Authorization).toBe('Bearer new-tok')
  })

  it('reports a 403 as Google refusing the agent client', async () => {
    const { fetchImpl } = recordingFetch((call) => call.body.method === 'tools/call'
      ? jsonResponse({ error: { message: 'client is not an agent client' } }, { status: 403 })
      : new Response(null, { status: 405 }))
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    await expect(transport.callTool('get_event', {})).rejects.toMatchObject({ code: 'GOOGLE_MCP_FORBIDDEN', status: 403 })
  })

  it('opens a new session once when the old one expired', async () => {
    let sessions = 0
    let toolCalls = 0
    const { fetchImpl } = recordingFetch((call) => {
      if (call.body.method === 'initialize') {
        sessions += 1
        return jsonResponse({ jsonrpc: '2.0', id: call.body.id, result: {} }, { headers: { 'Mcp-Session-Id': `sess-${sessions}` } })
      }
      if (call.body.method === 'notifications/initialized') return new Response(null, { status: 202 })
      toolCalls += 1
      if (toolCalls === 1) return new Response('', { status: 404 })
      return jsonResponse(toolResult(call.body.id, { ok: true }))
    })
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    await expect(transport.callTool('get_event', {})).resolves.toEqual({ ok: true })
    expect(sessions).toBe(2)
  })

  it('throws a GoogleMcpError on a JSON-RPC error', async () => {
    const { fetchImpl } = recordingFetch((call) => call.body.method === 'tools/call'
      ? jsonResponse({ jsonrpc: '2.0', id: call.body.id, error: { code: -32602, message: 'bad params' } })
      : new Response(null, { status: 405 }))
    const transport = new GoogleMcpTransport({ endpoint: 'https://mcp.test', accessToken: async () => 'tok', fetchImpl })
    const failure = await transport.callTool('get_event', {}).catch((error: unknown) => error) as GoogleMcpError
    expect(failure).toBeInstanceOf(GoogleMcpError)
    expect(failure.code).toBe('GOOGLE_MCP_RPC_ERROR')
  })
})
