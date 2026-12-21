export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar'
export const GOOGLE_MAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send'
export const GOOGLE_MAIL_COMPOSE_SCOPE = 'https://www.googleapis.com/auth/gmail.compose'
export const GOOGLE_MAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
export const GOOGLE_MAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify'
export const MICROSOFT_CALENDAR_SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite'
export const MICROSOFT_MAIL_SCOPE = 'https://graph.microsoft.com/Mail.Send'
export const MICROSOFT_MAIL_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read'
export const MICROSOFT_MAIL_READ_WRITE_SCOPE = 'https://graph.microsoft.com/Mail.ReadWrite'

export function hasScope(grantedScopes: string[] | null, required: string): boolean {
  if (!grantedScopes || grantedScopes.length === 0) return false
  return grantedScopes.includes(required)
}

export function hasGmailScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, GOOGLE_MAIL_SCOPE)
}

export function hasGmailDraftScope(grantedScopes: string[] | null): boolean {
  return (
    hasScope(grantedScopes, GOOGLE_MAIL_COMPOSE_SCOPE) ||
    hasScope(grantedScopes, GOOGLE_MAIL_MODIFY_SCOPE)
  )
}

export function hasGmailReadScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, GOOGLE_MAIL_READ_SCOPE)
}

export function hasGmailModifyScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, GOOGLE_MAIL_MODIFY_SCOPE)
}

export function hasMicrosoftMailScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, MICROSOFT_MAIL_SCOPE)
}

export function hasMicrosoftDraftScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, MICROSOFT_MAIL_READ_WRITE_SCOPE)
}

export function hasMicrosoftMailReadScope(grantedScopes: string[] | null): boolean {
  return hasScope(grantedScopes, MICROSOFT_MAIL_READ_SCOPE)
}
