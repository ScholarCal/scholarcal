import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

export type NativeOAuthProvider = 'google' | 'microsoft'

export type NativeOAuthState = {
  userId: string
  provider: NativeOAuthProvider
  requestedScopes: string[]
  returnUrl: string
}

const STATE_PREFIX = 'native.'
const STATE_TTL_MS = 10 * 60 * 1000
const ALLOWED_RETURN_URLS = new Set([
  'scholarcal://oauth/google',
  'scholarcal://oauth/microsoft',
])

function hashState(state: string): string {
  return createHash('sha256').update(state).digest('hex')
}

export function isNativeOAuthState(state: string | null | undefined): state is string {
  return typeof state === 'string' && state.startsWith(STATE_PREFIX) && state.length > STATE_PREFIX.length + 20
}

export function normalizeNativeOAuthScopes(scopes: readonly string[]): string[] {
  return Array.from(new Set(scopes.map((scope) => scope.trim()).filter(Boolean))).sort()
}

export function nativeOAuthReturnUrl(provider: NativeOAuthProvider): string {
  return `scholarcal://oauth/${provider}`
}

export async function createNativeOAuthState(
  db: SupabaseClient,
  input: Omit<NativeOAuthState, 'returnUrl'> & { returnUrl?: string },
): Promise<string> {
  const returnUrl = input.returnUrl ?? nativeOAuthReturnUrl(input.provider)
  if (!ALLOWED_RETURN_URLS.has(returnUrl)) {
    throw new Error('Unsupported native OAuth return URL')
  }

  const state = `${STATE_PREFIX}${randomBytes(32).toString('base64url')}`
  const { error } = await (db as any).from('native_oauth_states').insert({
    state_hash: hashState(state),
    user_id: input.userId,
    provider: input.provider,
    requested_scopes: normalizeNativeOAuthScopes(input.requestedScopes),
    return_url: returnUrl,
    expires_at: new Date(Date.now() + STATE_TTL_MS).toISOString(),
  })

  if (error) throw error
  return state
}

export async function consumeNativeOAuthState(
  db: SupabaseClient,
  state: string,
  expectedProvider: NativeOAuthProvider,
): Promise<NativeOAuthState | null> {
  if (!isNativeOAuthState(state)) return null

  const consumedAt = new Date().toISOString()
  const { data, error } = await (db as any)
    .from('native_oauth_states')
    .update({ consumed_at: consumedAt })
    .eq('state_hash', hashState(state))
    .eq('provider', expectedProvider)
    .is('consumed_at', null)
    .gt('expires_at', consumedAt)
    .select('user_id, provider, requested_scopes, return_url')
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const returnUrl = typeof data.return_url === 'string' ? data.return_url : ''
  if (!ALLOWED_RETURN_URLS.has(returnUrl)) return null

  return {
    userId: data.user_id,
    provider: data.provider,
    requestedScopes: normalizeNativeOAuthScopes(data.requested_scopes ?? []),
    returnUrl,
  }
}

export function buildNativeOAuthResultUrl(
  returnUrl: string,
  result: { status: 'connected' | 'error'; error?: string },
): string {
  if (!ALLOWED_RETURN_URLS.has(returnUrl)) {
    throw new Error('Unsupported native OAuth return URL')
  }
  const url = new URL(returnUrl)
  url.searchParams.set('status', result.status)
  if (result.error) url.searchParams.set('error', result.error)
  return url.toString()
}
