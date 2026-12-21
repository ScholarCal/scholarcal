/**
 * A small MCP client for Google's Workspace MCP servers (SEC-015).
 *
 * It speaks JSON-RPC 2.0 over Streamable HTTP: one POST per request, answered
 * either as plain JSON or as a short server-sent event stream. It opens a
 * session with `initialize` first and keeps the server's `Mcp-Session-Id`.
 * Google's pages show only bare `tools/call` requests, so a server that does
 * not know `initialize` is treated as stateless and the call goes ahead.
 *
 * lib/mcp/client.ts is not reused: it parses only JSON bodies and never opens
 * a session, which is fine for the MCP servers people add themselves but not
 * for a server that may answer with an event stream.
 */
export const MCP_PROTOCOL_VERSION = '2025-06-18'

export class GoogleMcpError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number) {
    super(message)
    this.name = 'GoogleMcpError'
  }
}

/** The server ran the tool and reported that it failed. */
export class GoogleMcpToolError extends Error {
  constructor(readonly tool: string, message: string) {
    super(message)
    this.name = 'GoogleMcpToolError'
  }
}

type JsonRpcMessage = {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export type GoogleMcpTransportOptions = {
  endpoint: string
  /** A current access token for the agent OAuth client. */
  accessToken: () => Promise<string>
  /** Called once after a 401 to get a refreshed token. */
  refreshAccessToken?: () => Promise<string>
  fetchImpl?: typeof fetch
}

/** Reads the JSON-RPC messages out of a text/event-stream body. */
export function parseSseMessages(body: string): JsonRpcMessage[] {
  const messages: JsonRpcMessage[] = []
  for (const block of body.replace(/\r\n/g, '\n').split('\n\n')) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n')
      .trim()
    if (!data) continue
    try {
      const parsed = JSON.parse(data) as JsonRpcMessage | JsonRpcMessage[]
      messages.push(...(Array.isArray(parsed) ? parsed : [parsed]))
    } catch {
      // A keep-alive or a comment, not a message.
    }
  }
  return messages
}

/** What a tools/call result carries: structured content first, then JSON text. */
export function toolResultValue(tool: string, result: unknown): unknown {
  const value = (result ?? {}) as {
    content?: Array<{ type?: string; text?: string }>
    structuredContent?: unknown
    isError?: boolean
  }
  const text = (value.content ?? [])
    .filter((item) => item?.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text as string)
    .join('\n')
  if (value.isError) throw new GoogleMcpToolError(tool, text || `${tool} failed`)
  if (value.structuredContent !== undefined && value.structuredContent !== null) return value.structuredContent
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { text }
  }
}

export class GoogleMcpTransport {
  private sessionId: string | null = null
  private ready: Promise<void> | null = null
  private negotiatedVersion: string | null = null
  private nextId = 1
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: GoogleMcpTransportOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ensureSession()
    try {
      return toolResultValue(name, await this.request('tools/call', { name, arguments: args }))
    } catch (error) {
      // An expired session answers 404. Open a new one once and try again.
      if (error instanceof GoogleMcpError && error.code === 'GOOGLE_MCP_SESSION_EXPIRED') {
        this.sessionId = null
        this.ready = null
        await this.ensureSession()
        return toolResultValue(name, await this.request('tools/call', { name, arguments: args }))
      }
      throw error
    }
  }

  private ensureSession(): Promise<void> {
    if (!this.ready) {
      this.ready = this.initialize().catch((error) => {
        this.ready = null
        throw error
      })
    }
    return this.ready
  }

  private async initialize(): Promise<void> {
    try {
      const result = await this.request('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'ScholarCal', version: '1.0.0' },
      }) as { protocolVersion?: string } | undefined
      this.negotiatedVersion = typeof result?.protocolVersion === 'string' ? result.protocolVersion : MCP_PROTOCOL_VERSION
      await this.notify('notifications/initialized').catch(() => {})
    } catch (error) {
      // A stateless server may not implement initialize at all.
      if (error instanceof GoogleMcpError && (error.code === 'GOOGLE_MCP_METHOD_NOT_FOUND' || error.status === 405)) return
      throw error
    }
  }

  private async headers(token: string): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    }
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId
    if (this.negotiatedVersion) headers['MCP-Protocol-Version'] = this.negotiatedVersion
    return headers
  }

  private async post(body: string): Promise<Response> {
    let token = await this.options.accessToken()
    let response = await this.fetchImpl(this.options.endpoint, { method: 'POST', headers: await this.headers(token), body })
    if (response.status === 401 && this.options.refreshAccessToken) {
      token = await this.options.refreshAccessToken()
      response = await this.fetchImpl(this.options.endpoint, { method: 'POST', headers: await this.headers(token), body })
    }
    if (response.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
    if (response.status === 404 && this.sessionId) {
      throw new GoogleMcpError('The MCP session expired.', 'GOOGLE_MCP_SESSION_EXPIRED', 404)
    }
    if (response.status === 403) {
      // Google blocks MCP calls from an OAuth client that is not marked as an agent client.
      throw new GoogleMcpError(await errorText(response, 'Google refused the MCP call.'), 'GOOGLE_MCP_FORBIDDEN', 403)
    }
    if (response.status === 429) {
      throw new GoogleMcpError(await errorText(response, 'Google MCP quota reached.'), 'GOOGLE_MCP_RATE_LIMITED', 429)
    }
    if (!response.ok && response.status !== 202) {
      throw new GoogleMcpError(await errorText(response, `Google MCP request failed (${response.status}).`), 'GOOGLE_MCP_HTTP_ERROR', response.status)
    }
    const session = response.headers.get('mcp-session-id')
    if (session) this.sessionId = session
    return response
  }

  private async notify(method: string): Promise<void> {
    await this.post(JSON.stringify({ jsonrpc: '2.0', method }))
  }

  private async request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++
    const response = await this.post(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    const contentType = response.headers.get('content-type') ?? ''
    const text = await response.text()
    const messages = contentType.includes('text/event-stream')
      ? parseSseMessages(text)
      : (() => {
          try {
            const parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[]
            return Array.isArray(parsed) ? parsed : [parsed]
          } catch {
            throw new GoogleMcpError('Google MCP answered with a body that is not JSON.', 'GOOGLE_MCP_BAD_RESPONSE', response.status)
          }
        })()
    const message = messages.find((item) => item.id === id) ?? messages.find((item) => item.result !== undefined || item.error)
    if (!message) throw new GoogleMcpError(`Google MCP sent no answer to ${method}.`, 'GOOGLE_MCP_BAD_RESPONSE', response.status)
    if (message.error) {
      const code = message.error.code === -32601 ? 'GOOGLE_MCP_METHOD_NOT_FOUND' : 'GOOGLE_MCP_RPC_ERROR'
      throw new GoogleMcpError(message.error.message || `${method} failed`, code)
    }
    return message.result
  }
}

async function errorText(response: Response, fallback: string): Promise<string> {
  const text = await response.text().catch(() => '')
  if (!text) return fallback
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string }
    if (typeof parsed.error === 'string') return parsed.error
    if (parsed.error?.message) return parsed.error.message
  } catch {
    // fall through to the raw text
  }
  return text.slice(0, 300)
}
