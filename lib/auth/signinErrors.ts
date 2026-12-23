import type { SignInProviderId } from './signinProviders'

/**
 * What the sign-in page says when the OAuth callback sends someone back.
 *
 * The callback used to forward bare codes (`callback_error`, `missing_code`),
 * and the page printed them verbatim. When GitHub (or any provider) refused the
 * sign-in, Supabase Auth redirected with `error` / `error_description` and no
 * `code`; the callback dropped that description and the person saw
 * "callback_error" with nothing to act on, and nothing was logged.
 */

export const PROVIDER_NAMES: Record<SignInProviderId, string> = {
  google: 'Google',
  azure: 'Microsoft',
  apple: 'Apple',
  github: 'GitHub',
}

/**
 * Supabase Auth's own wording is fine to show, but bounded and single-line.
 * Callers pass values URLSearchParams already decoded, so a literal "+" is
 * real text (user+github@example.com) and must survive.
 */
export function sanitizeProviderErrorReason(reason: string | null | undefined): string | null {
  if (!reason) return null
  const cleaned = reason.replace(/\s+/g, ' ').trim()
  if (!cleaned) return null
  return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned
}

export function describeSignInError(params: URLSearchParams): string | null {
  const error = params.get('error')
  if (!error) return null

  const providerParam = params.get('provider')
  const providerName = providerParam && providerParam in PROVIDER_NAMES
    ? PROVIDER_NAMES[providerParam as SignInProviderId]
    : null
  const via = providerName ? `${providerName} sign-in` : 'Sign-in'

  if (error === 'provider_error') {
    const reason = sanitizeProviderErrorReason(params.get('reason'))
    return reason ? `${via} failed: ${reason}` : `${via} failed. Please try again.`
  }
  if (error === 'identity_link_failed') {
    return `${via} finished, but that account could not be linked. Please try again.`
  }
  if (error === 'callback_error') {
    const code = params.get('code')
    return `${via} did not finish${code ? ` (${code})` : ''}. Please try again.`
  }
  return sanitizeProviderErrorReason(error)
}
