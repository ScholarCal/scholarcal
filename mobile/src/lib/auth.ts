import { Browser } from '@capacitor/browser'
import { createClient } from '@supabase/supabase-js'
import {
  getOAuthProviderAuthorizationOptions,
  type SignInProviderId,
} from '../../../lib/auth/signinProviders'
import {
  buildNativeOAuthCallbackUrl,
  resolveCallbackProvider,
} from '../../../lib/auth/signinRedirect'
import { keepSessionWhenRateLimited } from './sessionBootstrap'
import {
  getMissingDisplayNamePatch,
  hasLinkedProviderIdentity,
} from '../../../lib/auth/authUser'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || import.meta.env.NEXT_PUBLIC_SUPABASE_URL || 'https://invalid.supabase.co'
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  || import.meta.env.VITE_SUPABASE_ANON_KEY
  || import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  || import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  || 'missing-public-key'

export const authConfigured = !supabaseUrl.includes('invalid.supabase.co') && supabaseKey !== 'missing-public-key'

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    flowType: 'pkce',
    detectSessionInUrl: false,
    persistSession: true,
    autoRefreshToken: true,
  },
  global: { fetch: keepSessionWhenRateLimited((input, init) => fetch(input, init)) },
})

export type NativeAuthProvider = SignInProviderId

export async function signInWithEmailPassword(email: string, password: string) {
  if (!authConfigured) throw new Error('Mobile Supabase environment variables are not configured.')
  const normalizedEmail = email.trim()
  if (!normalizedEmail || !password) throw new Error('Enter your email and password.')

  const { error } = await supabase.auth.signInWithPassword({
    email: normalizedEmail,
    password,
  })
  if (error) throw error
}

export async function signInWithProvider(provider: NativeAuthProvider) {
  if (!authConfigured) throw new Error('Mobile Supabase environment variables are not configured.')
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: buildNativeOAuthCallbackUrl(provider),
      skipBrowserRedirect: true,
      ...getOAuthProviderAuthorizationOptions(provider),
    },
  })
  if (error) throw error
  if (!data.url) throw new Error('The identity provider did not return an authorization URL.')
  await Browser.open({ url: data.url, presentationStyle: 'popover' })
}

/**
 * Matches URLs the app should treat as a sign-in callback: the custom-scheme
 * redirect we request (`scholarcal://auth/callback`), plus universal links that
 * carry an auth code on the site root or an /auth path. The latter happens when
 * Supabase's redirect allowlist rejects the custom scheme and falls back to the
 * Site URL — recovering here keeps the user out of a web/app sign-in loop.
 */
export function isAuthCallbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'scholarcal:') {
      return `${parsed.hostname}${parsed.pathname}`.startsWith('auth/callback')
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (!parsed.searchParams.has('code') && !parsed.searchParams.has('error_description')) return false
    return parsed.pathname === '/' || parsed.pathname.startsWith('/auth')
  } catch {
    return false
  }
}

export async function completeAuthCallback(url: string) {
  try {
    const parsed = new URL(url)
    const code = parsed.searchParams.get('code')
    const callbackError = parsed.searchParams.get('error_description') || parsed.searchParams.get('error')
    if (callbackError) throw new Error(callbackError)
    if (!code) throw new Error('The sign-in callback did not include an authorization code.')

    const expectedProvider = resolveCallbackProvider(parsed.searchParams)
    const { data, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
    if (exchangeError) throw exchangeError

    if (expectedProvider && !hasLinkedProviderIdentity(data.user, expectedProvider)) {
      const { data: identitiesData, error: identitiesError } = await supabase.auth.getUserIdentities()
      if (identitiesError || !hasLinkedProviderIdentity({ identities: identitiesData.identities }, expectedProvider)) {
        throw new Error(`The ${expectedProvider} identity was not linked to this account.`)
      }
    }

    const namePatch = getMissingDisplayNamePatch(data.user)
    if (namePatch) {
      const { error: metadataError } = await supabase.auth.updateUser({ data: namePatch })
      if (metadataError) console.warn('Unable to save OAuth display-name fallback:', metadataError.message)
    }
  } finally {
    await Browser.close().catch(() => undefined)
  }
}
