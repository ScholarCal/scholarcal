import { enabled,resources } from '../mcpOAuth/config'
import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

const API_KEY_PREFIX = 'sc-'

export type ApiKeyResult = {
  key: string
  keyHash: string
  keyPrefix: string
}

export type ValidatedKey = {
  userId: string
  scopes: string[]
  /** The api_keys row id (lets a device recognize its own key, DEV-024). */
  credential?: 'oauth'
  grantId?: string
  keyId?: string
}

/**
 * Generate a new API key with its hash and display prefix.
 */
export function generateApiKey(): ApiKeyResult {
  const raw = randomBytes(24).toString('hex') // 48 hex chars
  const key = `${API_KEY_PREFIX}${raw}`
  const keyHash = hashApiKey(key)
  const keyPrefix = `${key.slice(0, 12)}...`
  return { key, keyHash, keyPrefix }
}

/**
 * SHA-256 hash for secure storage.
 */
export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/**
 * Validate an API key from the Authorization header against the database.
 * Updates last_used_at on success.
 * Returns null if invalid.
 */
export async function validateApiKeyFromHeader(
  supabase: SupabaseClient,
  authHeader: string,
): Promise<ValidatedKey | null> {
  if (!authHeader.startsWith('Bearer ')) return null

  const key = authHeader.slice(7)
  if (enabled() && key.startsWith('sc_at_')) {
    const {data,error}=await (supabase as any).rpc('mcp_validate',{digest_in:hashApiKey(key), resources})
    return error || !data ? null : {...data,credential:'oauth'}
  }
  if (!key.startsWith(API_KEY_PREFIX) || key.length < 10) return null

  const keyHash = hashApiKey(key)

  const { data, error } = await (supabase as any)
    .from('api_keys')
    .select(enabled() ? 'id,user_id,scopes,revoked_at,expires_at,oauth_backing' : 'id, user_id, scopes, revoked_at, expires_at')
    .eq('key_hash', keyHash)
    .maybeSingle()

  if (error || !data || data.oauth_backing) return null

  // Check not revoked
  if (data.revoked_at) return null

  // Check not expired
  if (data.expires_at && new Date(data.expires_at) < new Date()) return null

  // Update last_used_at (best-effort)
  await (supabase as any)
    .from('api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', data.id)

  return {
    userId: data.user_id,
    scopes: data.scopes ?? ['agent:read', 'agent:write'],
    keyId: data.id,
  }
}

/**
 * Check if the given scopes include the required scope.
 */
export function requireScope(scopes: string[], required: string): boolean {
  return scopes.includes(required) || scopes.includes('*')
}
