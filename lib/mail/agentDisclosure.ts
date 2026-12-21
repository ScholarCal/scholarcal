type AuthUserLike = {
  email?: string | null
  user_metadata?: Record<string, unknown> | null
  identities?: Array<{ identity_data?: Record<string, unknown> | null }> | null
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

export function getMailAgentSenderName(user: AuthUserLike): string | null {
  const metadata = user.user_metadata ?? {}
  const metadataName = firstString(
    metadata.full_name,
    metadata.name,
    metadata.display_name,
    metadata.user_name
  )
  if (metadataName) return metadataName

  for (const identity of user.identities ?? []) {
    const identityData = identity.identity_data ?? {}
    const identityName = firstString(
      identityData.full_name,
      identityData.name,
      identityData.display_name,
      identityData.given_name,
      identityData.preferred_username,
    )
    if (identityName) return identityName
  }

  const emailPrefix = user.email?.split('@')[0]?.trim()
  if (!emailPrefix) return null

  const cleaned = emailPrefix
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
  return cleaned || null
}

export function formatScholarCalAgentDisclosure(senderName: string | null): string {
  const cleanedName = senderName?.trim()
  if (!cleanedName) {
    return 'This message was sent by your ScholarCal agent.'
  }

  const possessive = cleanedName.endsWith('s') ? `${cleanedName}'` : `${cleanedName}'s`
  return `This message was sent by ${possessive} ScholarCal agent.`
}

export function appendScholarCalAgentDisclosure(body: string, senderName: string | null): string {
  if (/This message was sent by .+ ScholarCal agent\./i.test(body)) {
    return body
  }

  return `${body.trimEnd()}\n\n--\n${formatScholarCalAgentDisclosure(senderName)}`
}
