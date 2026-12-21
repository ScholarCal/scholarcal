export const SIGN_IN_PROVIDER_IDS = ['google', 'azure', 'apple', 'github'] as const

export type SignInProviderId = (typeof SIGN_IN_PROVIDER_IDS)[number]

export interface SignInProvider {
  id: SignInProviderId
  label: string
  enabled: boolean
  comingSoon: boolean
}

/**
 * The OAuth providers offered on the sign-in page, in display order.
 *
 * WalletAuth offers Ethereum and Solana separately via server challenges (WAL-001).
 * Provider credentials live in Supabase and are never checked into the app.
 */
export function getSignInProviders(): SignInProvider[] {
  return [
    { id: 'google', label: 'Sign in with Google', enabled: true, comingSoon: false },
    { id: 'azure', label: 'Sign in with Microsoft', enabled: true, comingSoon: false },
    { id: 'apple', label: 'Sign in with Apple', enabled: true, comingSoon: false },
    { id: 'github', label: 'Sign in with GitHub', enabled: true, comingSoon: false },
  ]
}

export function isSignInProviderId(value: string | null): value is SignInProviderId {
  return value !== null && (SIGN_IN_PROVIDER_IDS as readonly string[]).includes(value)
}

export interface OAuthProviderAuthorizationOptions {
  scopes?: string
  queryParams?: Record<string, string>
}

/** Provider-specific consent options shared by the web and native shells. */
export function getOAuthProviderAuthorizationOptions(
  provider: SignInProviderId,
): OAuthProviderAuthorizationOptions {
  if (provider === 'google') {
    return { queryParams: { access_type: 'offline', prompt: 'consent' } }
  }
  if (provider === 'azure') return { scopes: 'email' }
  return {}
}
