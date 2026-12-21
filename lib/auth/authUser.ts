import type { SignInProviderId } from './signinProviders'

export interface AuthUserLike {
  email?: string | null
  user_metadata?: Record<string, unknown> | null
  identities?: Array<{ provider?: string | null }> | null
}

const DISPLAY_NAME_KEYS = ['full_name', 'name', 'display_name', 'user_name', 'preferred_username'] as const

/** Used when we know nothing at all about who this is. */
const GENERIC_DISPLAY_NAME = 'ScholarCal User'

function providedDisplayName(user: AuthUserLike): string | null {
  const metadata = user.user_metadata ?? {}
  for (const key of DISPLAY_NAME_KEYS) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function emailDisplayName(email: string | null | undefined): string | null {
  if (!email || email.toLowerCase().endsWith('@privaterelay.appleid.com')) return null
  const localPart = email.split('@')[0]?.split('+')[0]
  if (!localPart) return null

  const words = localPart
    .replace(/[._-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)

  if (words.length === 0) return null
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

export function resolveUserDisplayName(user: AuthUserLike): string {
  return providedDisplayName(user) ?? emailDisplayName(user.email) ?? GENERIC_DISPLAY_NAME
}

/**
 * How to address someone directly — the greeting on the dashboard, and anywhere
 * else that speaks to the user rather than about them.
 *
 * The first token of the resolved display name, because "Welcome back, I Risden!"
 * reads like a form letter where "Welcome back, I!" reads like a greeting. It
 * falls through the same chain as `resolveUserDisplayName`, so someone who has
 * never set a name still gets their email's local part rather than the raw
 * address (MAIL-013 makes the same requirement of mail signatures).
 */
export function resolveUserGreetingName(user: AuthUserLike): string {
  const displayName = resolveUserDisplayName(user)
  // The generic fallback is a fine label in a member list and a bad way to greet
  // somebody — "Welcome back, ScholarCal!" is worse than not using a name.
  if (displayName === GENERIC_DISPLAY_NAME) return 'there'
  const [firstToken] = displayName.trim().split(/\s+/)
  return firstToken || 'there'
}

export function getMissingDisplayNamePatch(
  user: AuthUserLike,
): { full_name: string; name: string; display_name: string } | null {
  if (providedDisplayName(user)) return null
  const displayName = resolveUserDisplayName(user)
  return { full_name: displayName, name: displayName, display_name: displayName }
}

export function hasLinkedProviderIdentity(
  user: AuthUserLike,
  provider: SignInProviderId,
): boolean {
  return (user.identities ?? []).some((identity) => identity.provider === provider)
}
