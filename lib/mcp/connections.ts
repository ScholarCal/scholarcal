export type McpTransportType = 'streamable_http'
export type McpAuthType = 'none' | 'bearer' | 'oauth'
export type McpConnectionStatus = 'active' | 'inactive' | 'error'

export type McpConnectionRow = {
  id: string
  user_id: string
  name: string
  server_url: string
  transport: McpTransportType
  auth_type: McpAuthType
  auth_secret_id: string | null
  allowed_tools: string[]
  status: McpConnectionStatus
  last_connected_at: string | null
  preset_id?: string | null
  created_at?: string
  updated_at?: string
}

export type PublicMcpConnection = Omit<McpConnectionRow, 'auth_secret_id'>

export type CreateMcpConnectionInput = {
  name: string
  server_url: string
  transport?: McpTransportType
  auth_type?: McpAuthType
  auth_secret_id?: string | null
  allowed_tools?: string[]
  status?: McpConnectionStatus
  preset_id?: string | null
}

export type UpdateMcpConnectionInput = Partial<Pick<
  CreateMcpConnectionInput,
  'name' | 'server_url' | 'transport' | 'auth_type' | 'auth_secret_id' | 'allowed_tools' | 'status' | 'preset_id'
>>

const PUBLIC_COLUMNS = 'id,user_id,name,server_url,transport,auth_type,allowed_tools,status,last_connected_at,preset_id,created_at,updated_at'

function stripSecretId(row: McpConnectionRow): PublicMcpConnection {
  const { auth_secret_id: _authSecretId, ...publicRow } = row
  return publicRow
}

function normalizeAllowedTools(tools: unknown): string[] {
  return Array.isArray(tools) ? tools.filter((tool): tool is string => typeof tool === 'string') : []
}

function normalizeRow(row: McpConnectionRow): PublicMcpConnection {
  return stripSecretId({
    ...row,
    transport: row.transport ?? 'streamable_http',
    auth_type: row.auth_type ?? 'none',
    allowed_tools: normalizeAllowedTools(row.allowed_tools),
    status: row.status ?? 'active',
    last_connected_at: row.last_connected_at ?? null,
  })
}

export async function createMcpConnection(
  db: any,
  userId: string,
  input: CreateMcpConnectionInput,
): Promise<PublicMcpConnection> {
  const payload = {
    user_id: userId,
    name: input.name,
    server_url: input.server_url,
    transport: input.transport ?? 'streamable_http',
    auth_type: input.auth_type ?? 'none',
    auth_secret_id: input.auth_secret_id ?? null,
    allowed_tools: input.allowed_tools ?? [],
    status: input.status ?? 'active',
    preset_id: input.preset_id ?? null,
  }

  const { data, error } = await db
    .from('mcp_connections')
    .insert(payload)
    .select(PUBLIC_COLUMNS)
    .single()

  if (error) throw new Error(error.message ?? 'Failed to create MCP connection')
  return normalizeRow(data)
}

export async function listMcpConnections(db: any, userId: string): Promise<PublicMcpConnection[]> {
  const { data, error } = await db
    .from('mcp_connections')
    .select(PUBLIC_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) throw new Error(error.message ?? 'Failed to list MCP connections')
  return (data ?? []).map((row: McpConnectionRow) => normalizeRow(row))
}

export async function getMcpConnection(
  db: any,
  userId: string,
  id: string,
): Promise<PublicMcpConnection | null> {
  const { data, error } = await db
    .from('mcp_connections')
    .select(PUBLIC_COLUMNS)
    .eq('user_id', userId)
    .eq('id', id)
    .single()

  if (error) {
    if (error.code === 'PGRST116') return null
    throw new Error(error.message ?? 'Failed to get MCP connection')
  }
  return data ? normalizeRow(data) : null
}

export async function updateMcpConnection(
  db: any,
  userId: string,
  id: string,
  input: UpdateMcpConnectionInput,
): Promise<PublicMcpConnection> {
  const { data, error } = await db
    .from('mcp_connections')
    .update(input)
    .eq('user_id', userId)
    .eq('id', id)
    .select(PUBLIC_COLUMNS)
    .single()

  if (error) throw new Error(error.message ?? 'Failed to update MCP connection')
  return normalizeRow(data)
}

export async function deleteMcpConnection(db: any, userId: string, id: string): Promise<void> {
  const { error } = await db
    .from('mcp_connections')
    .delete()
    .eq('user_id', userId)
    .eq('id', id)

  if (error) throw new Error(error.message ?? 'Failed to delete MCP connection')
}
