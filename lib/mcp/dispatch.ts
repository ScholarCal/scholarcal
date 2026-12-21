import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { createMcpClientFromConnection, type McpToolResult } from './client'
import { getMcpConnection, listMcpConnections, type PublicMcpConnection } from './connections'
import { isToolAllowed } from './toolAllowlist'
import { getMcpBearerToken } from './secrets'

export type McpAuthorizationResult = { ok: true } | { ok: false; error: string }

export function authorizeMcpToolCall(
  connection: PublicMcpConnection,
  userId: string,
  toolName: string,
): McpAuthorizationResult {
  if (connection.user_id !== userId) return { ok: false, error: 'MCP connection not found' }
  if (connection.status !== 'active') return { ok: false, error: 'MCP connection is not active' }
  if (!isToolAllowed(toolName, connection.allowed_tools)) return { ok: false, error: `MCP tool is not allowed: ${toolName}` }
  return { ok: true }
}

export async function dispatchMcpToolCall(input: {
  db: SupabaseClient
  userId: string
  connectionId: string
  toolName: string
  args: Record<string, unknown>
  secretDb?: SupabaseClient
}): Promise<McpToolResult> {
  const connection = await getMcpConnection(input.db, input.userId, input.connectionId)
  if (!connection) throw new Error('MCP connection not found')
  const authorization = authorizeMcpToolCall(connection, input.userId, input.toolName)
  if (!authorization.ok) throw new Error(authorization.error)

  const secretDb = input.secretDb ?? createAdminClient()
  const bearerToken = connection.auth_type === 'bearer'
    ? await getMcpBearerToken(secretDb, input.userId, connection.id)
    : undefined
  if (connection.auth_type === 'bearer' && !bearerToken) throw new Error('MCP bearer token is unavailable')

  const client = createMcpClientFromConnection(connection, { bearerToken })
  try {
    await client.connect()
    return await client.callTool(input.toolName, input.args)
  } finally {
    await Promise.resolve(client.close()).catch(() => {})
  }
}

export type McpToolCatalogEntry = {
  connection_id: string
  connection_name: string
  tool_name: string
  description?: string
  input_schema?: unknown
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('MCP discovery timed out')), timeoutMs) }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function buildMcpToolCatalog(
  db: SupabaseClient,
  userId: string,
  options: { secretDb?: SupabaseClient; timeoutMs?: number; maxConnections?: number; maxToolsPerConnection?: number } = {},
): Promise<McpToolCatalogEntry[]> {
  const timeoutMs = options.timeoutMs ?? 2_500
  const maxConnections = options.maxConnections ?? 6
  const maxTools = options.maxToolsPerConnection ?? 20
  const secretDb = options.secretDb ?? createAdminClient()
  const connections = (await listMcpConnections(db, userId))
    .filter((connection) => connection.status === 'active' && connection.allowed_tools.length > 0)
    .slice(0, maxConnections)

  const catalogs = await Promise.all(connections.map(async (connection) => {
    try {
      const bearerToken = connection.auth_type === 'bearer'
        ? await getMcpBearerToken(secretDb, userId, connection.id)
        : undefined
      if (connection.auth_type === 'bearer' && !bearerToken) return []
      const client = createMcpClientFromConnection(connection, { bearerToken })
      try {
        await client.connect()
        const tools = await withTimeout(client.listTools(), timeoutMs)
        return tools.slice(0, maxTools).map((tool) => ({
          connection_id: connection.id,
          connection_name: connection.name,
          tool_name: tool.name,
          ...(tool.description ? { description: tool.description } : {}),
          ...(tool.inputSchema !== undefined ? { input_schema: tool.inputSchema } : {}),
        }))
      } finally {
        await Promise.resolve(client.close()).catch(() => {})
      }
    } catch {
      return []
    }
  }))
  return catalogs.flat()
}

export function formatMcpToolCatalog(entries: McpToolCatalogEntry[], maxBytes = 32_000): string {
  if (entries.length === 0) return ''
  const json = JSON.stringify(entries)
  const bounded = json.length > maxBytes ? `${json.slice(0, maxBytes)}]` : json
  return `\n\n━━━ CONNECTED MCP TOOLS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\nOnly use mcp_tool_call with an exact connection_id and tool_name from this catalog. Every call requires user confirmation.\n${bounded}`
}
