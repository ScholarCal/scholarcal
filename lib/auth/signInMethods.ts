import type { User, UserIdentity } from '@supabase/supabase-js'
import { SIGN_IN_PROVIDER_IDS, isSignInProviderId, type SignInProviderId } from './signinProviders'
import { PROVIDER_NAMES, sanitizeProviderErrorReason } from './signinErrors'

/**
 * SEC-016: several logins, one ScholarCal account.
 *
 * Events belong to the account, not to Google or GitHub. A login whose email
 * differs from the account's would otherwise open a new, empty account, so a
 * signed-in person can connect it here first. Supabase does the linking; it
 * comes back through /auth/callback marked `link=1`.
 */

export const SIGN_IN_METHODS_PATH = '/settings?tab=account'
const WALLET_EMAIL_SUFFIX = '@wallet.scholarcal.com'

export interface SignInMethod {
  id: SignInProviderId
  name: string
  identity: UserIdentity | null
  email: string | null
  canDisconnect: boolean
}

export function listSignInMethods(
  identities: readonly UserIdentity[],
  accountEmail: string | null | undefined,
): SignInMethod[] {
  const connected = SIGN_IN_PROVIDER_IDS.filter(id => identities.some(identity => identity.provider === id))
  // `unlink_wallet` never removes the last wallet of a wallet-made account, so
  // that wallet always remains. Any other account must keep another provider.
  const keepsWallet = accountEmail?.endsWith(WALLET_EMAIL_SUFFIX) ?? false
  return SIGN_IN_PROVIDER_IDS.map(id => {
    const identity = identities.find(item => item.provider === id) ?? null
    const email = identity?.identity_data?.email
    return {
      id,
      name: PROVIDER_NAMES[id],
      identity,
      email: typeof email === 'string' ? email : null,
      canDisconnect: identity !== null && (connected.length > 1 || keepsWallet),
    }
  })
}

/** The PKCE verifier is a host-only cookie, so linking must return to the host it began on. */
export function buildLinkCallbackUrl(browserOrigin: string, provider: SignInProviderId): string {
  const query = new URLSearchParams({ returnTo: SIGN_IN_METHODS_PATH, provider, link: '1' })
  return `${browserOrigin}/auth/callback?${query}`
}

export function isLinkCallback(params: URLSearchParams): boolean {
  return params.get('link') === '1'
}

/** Where the callback sends the person, with the outcome for `describeLinkResult`. */
export function linkResultPath(
  provider: SignInProviderId | null,
  errorCode?: string | null,
  reason?: string | null,
): string {
  if (!provider) return SIGN_IN_METHODS_PATH
  const query = errorCode
    ? new URLSearchParams({ link_provider: provider, link_error: errorCode, ...(reason ? { link_reason: reason } : {}) })
    : new URLSearchParams({ linked: provider })
  return `${SIGN_IN_METHODS_PATH}&${query}`
}

export function describeLinkFailure(provider: SignInProviderId, code?: string | null, reason?: string | null): string {
  const name = PROVIDER_NAMES[provider]
  if (code === 'identity_already_exists') {
    return `That ${name} login already belongs to another ScholarCal account, so it was not connected. Nothing changed in either account. Contact support if you want to move it here.`
  }
  if (code === 'manual_linking_disabled') return 'Connecting another login is not turned on yet. Please try again later.'
  const detail = sanitizeProviderErrorReason(reason)
  return detail ? `${name} could not be connected: ${detail}` : `${name} could not be connected. Please try again.`
}

export function describeLinkResult(params: URLSearchParams): { ok: boolean; message: string } | null {
  const linked = params.get('linked')
  if (isSignInProviderId(linked)) {
    return { ok: true, message: `${PROVIDER_NAMES[linked]} is connected. You can now sign in to this account with it.` }
  }
  const provider = params.get('link_provider')
  const code = params.get('link_error')
  if (!code || !isSignInProviderId(provider)) return null
  return { ok: false, message: describeLinkFailure(provider, code, params.get('link_reason')) }
}

const NEW_ACCOUNT_MS = 24 * 60 * 60 * 1000

/**
 * The login that just made this account, for "Already use ScholarCal?". Null
 * once the account is a day old, or if another login is already connected, so
 * a replayed intro never offers to remove an established account.
 */
export function newAccountProvider(
  user: Pick<User, 'created_at' | 'identities'> | null,
  now = Date.now(),
): SignInProviderId | null {
  if (!user || !(now - Date.parse(user.created_at) < NEW_ACCOUNT_MS)) return null
  const identities = user.identities ?? []
  const provider = identities[0]?.provider
  return identities.length === 1 && isSignInProviderId(provider) ? provider : null
}
