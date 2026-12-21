import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MAIL_COMPOSE_SCOPE,
  GOOGLE_MAIL_MODIFY_SCOPE,
  GOOGLE_MAIL_READ_SCOPE,
  GOOGLE_MAIL_SCOPE,
  MICROSOFT_CALENDAR_SCOPE,
  MICROSOFT_MAIL_READ_SCOPE,
  MICROSOFT_MAIL_READ_WRITE_SCOPE,
  MICROSOFT_MAIL_SCOPE,
} from './scopeCheck'
import { normalizeNativeOAuthScopes, type NativeOAuthProvider } from './nativeOAuthState'
import { stripRestrictedGmailScopes } from './inboxAccess'

export type NativeOAuthCapability = 'calendar' | 'mail' | 'inbox'

const MICROSOFT_BASE_SCOPES = [
  'offline_access',
  'https://graph.microsoft.com/User.Read',
  MICROSOFT_CALENDAR_SCOPE,
  'https://graph.microsoft.com/OnlineMeetings.ReadWrite',
]

export function resolveNativeOAuthScopes(
  provider: NativeOAuthProvider,
  capability: NativeOAuthCapability,
  existingScopes: readonly string[] = [],
  options: { allowRestrictedGmailScopes?: boolean } = {},
): string[] {
  // gmail.readonly/gmail.modify are restricted scopes limited to the inbox
  // beta allowlist (SEC-009); default deny so a caller can't leak them.
  const allowRestricted = options.allowRestrictedGmailScopes === true
  const scopes = provider === 'google' ? [GOOGLE_CALENDAR_SCOPE] : [...MICROSOFT_BASE_SCOPES]
  scopes.push(...(provider === 'google' && !allowRestricted ? stripRestrictedGmailScopes(existingScopes) : existingScopes))

  if (provider === 'google' && capability === 'mail') {
    scopes.push(GOOGLE_MAIL_SCOPE, GOOGLE_MAIL_COMPOSE_SCOPE)
  }
  if (provider === 'google' && capability === 'inbox' && allowRestricted) {
    scopes.push(GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE)
  }
  if (provider === 'microsoft' && capability === 'mail') {
    scopes.push(MICROSOFT_MAIL_SCOPE, MICROSOFT_MAIL_READ_WRITE_SCOPE)
  }
  if (provider === 'microsoft' && capability === 'inbox') {
    scopes.push(MICROSOFT_MAIL_READ_SCOPE)
  }

  return normalizeNativeOAuthScopes(scopes)
}

export function buildNativeProviderAuthorizationUrl(input: {
  provider: NativeOAuthProvider
  clientId: string
  redirectUri: string
  state: string
  scopes: readonly string[]
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: input.scopes.join(' '),
    state: input.state,
  })

  if (input.provider === 'google') {
    params.set('access_type', 'offline')
    params.set('prompt', 'consent')
    params.set('include_granted_scopes', 'true')
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
  }

  params.set('response_mode', 'query')
  // Force consent when requesting mail scopes so Microsoft actually grants the
  // new permission — adding scopes to an already-consented app can otherwise
  // return a token without them, causing a perpetual reconnect prompt.
  const needsConsent = input.scopes.some((scope) => scope.includes('Mail.'))
  params.set('prompt', needsConsent ? 'consent' : 'select_account')
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`
}
