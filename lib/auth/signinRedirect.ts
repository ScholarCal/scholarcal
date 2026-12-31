import { isSignInProviderId, type SignInProviderId } from './signinProviders'

/**
 * Resolves the post-sign-in destination from the sign-in page's search params.
 *
 * Middleware and the OAuth callback use `returnTo`; `next` is accepted as a
 * legacy fallback. Only same-origin relative paths are allowed — anything
 * absolute or protocol-relative would be an open redirect.
 */
export function resolveReturnTo(searchParams: URLSearchParams): string {
  const candidate = searchParams.get('returnTo') ?? searchParams.get('next')
  if (candidate && isSafeRelativePath(candidate)) {
    return candidate
  }
  return '/dashboard'
}

/**
 * Destination for an authenticated user who reaches an auth page. The sign-in
 * route may carry a trusted same-origin handoff (for example, the Chrome
 * extension callback), so middleware must not replace it with /dashboard.
 */
export function resolveAuthenticatedAuthDestination(
  pathname: string,
  searchParams: URLSearchParams,
): string {
  return pathname === '/auth/signin' ? resolveReturnTo(searchParams) : '/dashboard'
}

export function isSafeRelativePath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\')
}

export function buildWebOAuthCallbackUrl(
  configuredOrigin: string,
  returnTo: string,
  provider: SignInProviderId,
  browserOrigin = configuredOrigin,
): string {
  // Supabase stores the PKCE verifier in a host-only cookie. Switching between
  // www and the apex during GitHub sign-in leaves the callback without it.
  const useBrowserOrigin = (provider === 'github' || returnTo.startsWith('/oauth/authorize?')) &&
    (browserOrigin === 'https://scholarcal.com' || browserOrigin === 'https://www.scholarcal.com')
  const safeOrigin = (useBrowserOrigin ? browserOrigin : configuredOrigin).replace(/\/+$/, '')
  const safeReturnTo = isSafeRelativePath(returnTo) ? returnTo : '/dashboard'
  const query = new URLSearchParams({ returnTo: safeReturnTo, provider })
  return `${safeOrigin}/auth/callback?${query.toString()}`
}

export function buildNativeOAuthCallbackUrl(provider: SignInProviderId): string {
  const query = new URLSearchParams({ provider })
  return `scholarcal://auth/callback?${query.toString()}`
}

export function resolveCallbackProvider(searchParams: URLSearchParams): SignInProviderId | null {
  const provider = searchParams.get('provider')
  return isSignInProviderId(provider) ? provider : null
}
