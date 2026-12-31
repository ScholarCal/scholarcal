import {enabled,publicRoute} from '../mcpOAuth/config'
import { createClient as createSupabaseClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import type { Database } from '@/types/supabase'

export type RequestAuthMode = 'cookie' | 'bearer' | 'api_key'

export type AuthenticatedRequest = {
  supabase: SupabaseClient<Database>
  user: User
  authMode: RequestAuthMode
  keyId?: string
  scopes: string[]
}

type AuthenticateRequestOptions = {
  /** API keys are rejected unless a route explicitly opts into one scope. */
  apiKeyScope?: 'agent:read' | 'agent:write'
}

function getSupabasePublicKey(): string | null {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    ?? null
}

export function readBearerToken(request: Request): string | null {
  const authorization = request.headers.get('authorization')
  if (!authorization) return null

  const match = authorization.match(/^Bearer\s+([^\s]+)$/i)
  return match?.[1] ?? null
}

/**
 * Authenticate an API request using either a Supabase access token or the
 * existing cookie session. Bearer authentication takes precedence whenever an
 * Authorization header is present; an invalid bearer token never falls back to
 * ambient cookies.
 *
 * The returned Supabase client carries the same credentials used to
 * authenticate, so subsequent queries continue to be protected by RLS.
 */
export async function authenticateRequest(
  request: Request,
  options: AuthenticateRequestOptions = {},
): Promise<AuthenticatedRequest | null> {
  const authorization = request.headers.get('authorization')

  if (authorization !== null) {
    const connector = /^Bearer\s+sc_(at|rt)_/i.test(authorization)
    if (connector && (!enabled() || !publicRoute(request))) return null
    if (connector || authorization.startsWith('Bearer sc-')) {
      if (!options.apiKeyScope) return null
      const admin = createAdminClient()
      const key = await validateApiKeyFromHeader(admin, authorization)
      if (!key || !requireScope(key.scopes, options.apiKeyScope)) return null
      const { data, error } = await admin.auth.admin.getUserById(key.userId)
      if (error || !data.user) return null
      return {
        supabase: admin as SupabaseClient<Database>,
        user: data.user,
        authMode: 'api_key',
        keyId: key.keyId,
        scopes: key.scopes,
      }
    }

    const token = readBearerToken(request)
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const publicKey = getSupabasePublicKey()
    if (!token || !url || !publicKey) return null

    const supabase = createSupabaseClient<Database>(url, publicKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: { Authorization: `Bearer ${token}` },
      },
    })
    const { data: { user }, error } = await supabase.auth.getUser(token)
    if (error || !user) return null

    return { supabase, user, authMode: 'bearer', scopes: ['*'] }
  }

  const supabase = await createServerClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return null

  return { supabase, user, authMode: 'cookie', scopes: ['*'] }
}
