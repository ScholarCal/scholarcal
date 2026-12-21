import {
  MICROSOFT_MAIL_READ_SCOPE,
  MICROSOFT_MAIL_READ_WRITE_SCOPE,
  MICROSOFT_MAIL_SCOPE,
} from './scopeCheck'

export const MICROSOFT_BASE_SCOPES = [
  'offline_access',
  'https://graph.microsoft.com/User.Read',
  'https://graph.microsoft.com/Calendars.ReadWrite',
  'https://graph.microsoft.com/OnlineMeetings.ReadWrite',
] as const

function uniqueScopes(...scopeSets: Array<readonly string[] | null | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const scopes of scopeSets) {
    for (const rawScope of scopes ?? []) {
      const scope = rawScope.trim()
      if (!scope) continue

      const key = scope.toLocaleLowerCase('en-US')
      if (seen.has(key)) continue
      seen.add(key)
      result.push(scope)
    }
  }

  return result
}

export function buildMicrosoftRequestedScopes(
  existingScopes: readonly string[] | null | undefined,
  requestedCapability: string | null | undefined
): string[] {
  const capabilityScopes = requestedCapability === 'mail'
    ? [MICROSOFT_MAIL_SCOPE, MICROSOFT_MAIL_READ_WRITE_SCOPE]
    : requestedCapability === 'inbox'
      ? [MICROSOFT_MAIL_READ_SCOPE]
      : []

  return uniqueScopes(MICROSOFT_BASE_SCOPES, existingScopes, capabilityScopes)
}

export function serializeMicrosoftRequestedScopes(scopes: readonly string[]): string {
  return JSON.stringify(uniqueScopes(scopes))
}

export function parseMicrosoftRequestedScopes(value: string | undefined): string[] {
  if (!value) return [...MICROSOFT_BASE_SCOPES]

  const candidates = [value]
  try {
    const decoded = decodeURIComponent(value)
    if (decoded !== value) candidates.push(decoded)
  } catch {
    // The raw cookie value may already be decoded by Next.js.
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (!Array.isArray(parsed)) continue
      const scopes = parsed.filter((scope): scope is string => (
        typeof scope === 'string' && scope.trim().length > 0
      ))
      if (scopes.length > 0) return uniqueScopes(MICROSOFT_BASE_SCOPES, scopes)
    } catch {
      // Try a decoded candidate or use the safe calendar baseline below.
    }
  }

  return [...MICROSOFT_BASE_SCOPES]
}

const MICROSOFT_MAIL_CAPABILITY_SCOPES = [
  MICROSOFT_MAIL_SCOPE,
  MICROSOFT_MAIL_READ_WRITE_SCOPE,
  MICROSOFT_MAIL_READ_SCOPE,
] as const

export function mergeMicrosoftStoredScopes({
  existingScopes,
  requestedScopes,
  tokenResponseScope,
}: {
  existingScopes: readonly string[] | null | undefined
  requestedScopes: readonly string[]
  tokenResponseScope: string | null | undefined
}): string[] {
  const grantedScopes = tokenResponseScope?.split(/\s+/) ?? []
  const merged = uniqueScopes(requestedScopes, existingScopes, grantedScopes)

  // Persisting a *requested* mail scope that Microsoft never granted is the
  // reconnect-loop bug: the DB check passes, then the live Graph call 403s. Only
  // keep a mail capability scope if the token response actually granted it. The
  // token response lists granted scopes by short name (e.g. "Mail.ReadWrite")
  // while we store the full Graph URI — match on the short suffix, case-
  // insensitively, so the comparison is format-agnostic. When there is no grant
  // info at all, fall back to the merged set (prior behavior).
  const grantedLower = (tokenResponseScope ?? '').toLowerCase()
  if (!grantedLower) return merged

  return merged.filter((scope) => {
    if (!(MICROSOFT_MAIL_CAPABILITY_SCOPES as readonly string[]).includes(scope)) return true
    const shortName = scope.split('/').pop()?.toLowerCase() ?? ''
    return shortName ? grantedLower.includes(shortName) : true
  })
}

export function resolveMicrosoftRefreshToken(
  issuedRefreshToken: string | null | undefined,
  existingRefreshToken: string | null | undefined
): string | null {
  const issued = issuedRefreshToken?.trim()
  if (issued) return issued

  const existing = existingRefreshToken?.trim()
  return existing || null
}
