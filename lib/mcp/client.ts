import { filterTools, isToolAllowed, type ToolLike } from './toolAllowlist'
import type { PublicMcpConnection } from './connections'
import { asRedactionPolicy, type RedactionPolicy } from '@/lib/privacy/dataScope'

export type McpTool = ToolLike & {
  description?: string
  inputSchema?: unknown
}

export type McpToolResult = {
  content?: Array<Record<string, unknown>>
  structuredContent?: unknown
  [key: string]: unknown
}

export type McpTransport = {
  connect?: () => Promise<void>
  close?: () => Promise<void>
  listTools: () => Promise<{ tools?: McpTool[] } | McpTool[]>
  callTool: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>
}

export class ToolNotAllowedError extends Error {
  constructor(toolName: string) {
    super(`MCP tool is not allowed: ${toolName}`)
    this.name = 'ToolNotAllowedError'
  }
}

export function sanitizeToolResult(
  result: McpToolResult,
  options: { maxTextBytes?: number } = {},
): McpToolResult {
  const maxTextBytes = options.maxTextBytes ?? 16_000
  const sanitized: McpToolResult = {}

  if (Array.isArray(result.content)) {
    let remaining = maxTextBytes
    const content: Array<Record<string, unknown>> = []

    for (const item of result.content) {
      if (item?.type !== 'text' || typeof item.text !== 'string' || remaining <= 0) continue

      const text = item.text.slice(0, remaining)
      remaining -= text.length
      const next: Record<string, unknown> = { type: 'text', text }
      if (text.length < item.text.length) next.truncated = true
      content.push(next)
    }

    sanitized.content = content
  }

  if ('structuredContent' in result) {
    sanitized.structuredContent = result.structuredContent
  }

  return sanitized
}

export class McpConnection {
  private readonly transport: McpTransport
  private readonly allowedTools: string[]
  private readonly maxResultBytes: number
  private readonly resultRedaction: RedactionPolicy<McpToolResult, McpToolResult>

  constructor(options: {
    transport: McpTransport
    allowedTools?: string[] | null
    maxResultBytes?: number
    /** Swap how tool results are sanitized before reaching the model —
     *  defaults to sanitizeToolResult's byte-budget truncation. */
    resultRedaction?: RedactionPolicy<McpToolResult, McpToolResult>
  }) {
    this.transport = options.transport
    this.allowedTools = options.allowedTools ?? []
    this.maxResultBytes = options.maxResultBytes ?? 16_000
    this.resultRedaction = options.resultRedaction
      ?? asRedactionPolicy((result) => sanitizeToolResult(result, { maxTextBytes: this.maxResultBytes }))
  }

  async connect(): Promise<void> {
    await this.transport.connect?.()
  }

  async close(): Promise<void> {
    await this.transport.close?.()
  }

  async listTools(): Promise<McpTool[]> {
    return filterTools(await this.listAvailableTools(), this.allowedTools)
  }

  async listAvailableTools(): Promise<McpTool[]> {
    const response = await this.transport.listTools()
    return Array.isArray(response) ? response : response.tools ?? []
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    if (!isToolAllowed(name, this.allowedTools)) {
      throw new ToolNotAllowedError(name)
    }

    const result = await this.transport.callTool(name, args)
    return this.resultRedaction.redact(result)
  }
}

class StreamableHttpTransport implements McpTransport {
  private requestId = 1

  constructor(
    private readonly serverUrl: string,
    private readonly bearerToken?: string,
  ) {}

  async listTools(): Promise<{ tools?: McpTool[] }> {
    const result = await this.rpc('tools/list', {})
    return Array.isArray((result as { tools?: unknown }).tools)
      ? result as { tools?: McpTool[] }
      : { tools: [] }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    return await this.rpc('tools/call', { name, arguments: args }) as McpToolResult
  }

  private async rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(this.serverUrl, {
      method: 'POST',
      headers: {
        'Accept': 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        ...(this.bearerToken ? { Authorization: `Bearer ${this.bearerToken}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: this.requestId++,
        method,
        params,
      }),
    })

    if (!response.ok) {
      throw new Error(`MCP server returned ${response.status}`)
    }

    const payload = await response.json()
    if (payload?.error) {
      const message = typeof payload.error.message === 'string' ? payload.error.message : 'MCP tool error'
      throw new Error(message)
    }
    return payload?.result ?? payload
  }
}

export function createMcpClientFromConnection(
  connection: PublicMcpConnection,
  options: { bearerToken?: string } = {},
): McpConnection {
  return new McpConnection({
    transport: new StreamableHttpTransport(connection.server_url, options.bearerToken),
    allowedTools: connection.allowed_tools,
  })
}
