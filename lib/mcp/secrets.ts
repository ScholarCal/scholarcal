import type { SupabaseClient } from '@supabase/supabase-js'

export async function storeMcpBearerSecret(
  db: SupabaseClient,
  userId: string,
  token: string,
  existingSecretId?: string | null,
): Promise<string> {
  if (existingSecretId) {
    const { data, error } = await (db as any)
      .from('mcp_connection_secrets')
      .update({ secret_value: token, updated_at: new Date().toISOString() })
      .eq('id', existingSecretId)
      .eq('user_id', userId)
      .select('id')
      .single()
    if (error || !data) throw new Error(error?.message ?? 'Failed to rotate MCP bearer token')
    return data.id
  }

  const { data, error } = await (db as any)
    .from('mcp_connection_secrets')
    .insert({ user_id: userId, secret_value: token })
    .select('id')
    .single()
  if (error || !data) throw new Error(error?.message ?? 'Failed to store MCP bearer token')
  return data.id
}

export async function getMcpConnectionSecretId(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
): Promise<string | null> {
  const { data } = await (db as any)
    .from('mcp_connections')
    .select('auth_secret_id')
    .eq('id', connectionId)
    .eq('user_id', userId)
    .maybeSingle()
  return data?.auth_secret_id ?? null
}

export async function getMcpBearerToken(
  db: SupabaseClient,
  userId: string,
  connectionId: string,
): Promise<string | undefined> {
  const secretId = await getMcpConnectionSecretId(db, userId, connectionId)
  if (!secretId) return undefined
  const { data } = await (db as any)
    .from('mcp_connection_secrets')
    .select('secret_value')
    .eq('id', secretId)
    .eq('user_id', userId)
    .maybeSingle()
  return typeof data?.secret_value === 'string' ? data.secret_value : undefined
}

export async function deleteMcpSecret(db: SupabaseClient, userId: string, secretId: string | null): Promise<void> {
  if (!secretId) return
  const { error } = await (db as any)
    .from('mcp_connection_secrets')
    .delete()
    .eq('id', secretId)
    .eq('user_id', userId)
  if (error) throw new Error(error.message ?? 'Failed to delete MCP bearer token')
}
