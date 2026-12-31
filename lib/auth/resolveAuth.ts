import {enabled,publicRoute} from '../mcpOAuth/config'
import type { SupabaseClient } from '@supabase/supabase-js'
import { validateApiKeyFromHeader } from './apiKey'
import { createAdminClient } from '@/lib/supabase/admin'

export type AuthResult = {
  user: { id: string }
  authMethod: 'session' | 'api_key'
  scopes: string[]
}

export type ResolveAuthOptions = {
  /** Injectable for tests. Defaults to a service-role client. */
  adminClient?: SupabaseClient
}

/**
 * Resolve authentication from either API key or session.
 * Checks `Authorization: Bearer sc-...` first, falls back to Supabase session.
 * Returns null if neither method succeeds.
 *
 * `supabase` is only used for the session path. API keys are validated against
 * a service-role client instead -- see the comment on the key branch below.
 */
export async function resolveAuth(
  request: Request,
  supabase: SupabaseClient,
  options: ResolveAuthOptions = {},
): Promise<AuthResult | null> {
  // 1. Check for API key in Authorization header
  const authHeader = request.headers.get('authorization') ?? ''
  const connector = /^Bearer\s+sc_(at|rt)_/i.test(authHeader)
  if (connector && (!enabled() || !publicRoute(request))) return null
  if (connector || authHeader.startsWith('Bearer sc-')) {
    // Validating a credential is a privileged read. `api_keys` is protected by
    // RLS (`auth.uid() = user_id`), and an API-key request carries no session,
    // so `auth.uid()` is null and a caller-supplied anon client cannot see the
    // row it needs to check -- every key would look invalid. Build the admin
    // client lazily so routes that only ever use session auth keep working
    // without SUPABASE_SERVICE_ROLE_KEY configured.
    const admin = options.adminClient ?? createAdminClient()
    const result = await validateApiKeyFromHeader(admin, authHeader)
    if (result) {
      return {
        user: { id: result.userId },
        authMethod: 'api_key',
        scopes: result.scopes,
      }
    }
    // Invalid API key — don't fall through to session
    return null
  }

  // 2. Fall back to Supabase session
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return null

  return {
    user: { id: user.id },
    authMethod: 'session',
    scopes: ['*'], // session users have full access
  }
}
