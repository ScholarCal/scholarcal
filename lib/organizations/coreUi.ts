/**
 * Pure helpers for Settings -> Organizations and the calendar lists (ORG-011).
 * Kept free of React so they are unit-tested in the node test environment.
 */

export type UiOrganizationRole = 'owner' | 'admin' | 'member' | 'viewer'

const ROLE_LABELS: Record<UiOrganizationRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', viewer: 'Read-only' }

export function organizationRoleLabel(role: UiOrganizationRole, pending = false): string {
  return pending ? `${ROLE_LABELS[role]} · invited` : ROLE_LABELS[role]
}

export function canManageOrganization(role: UiOrganizationRole | null | undefined, pending = false): boolean {
  return !pending && (role === 'owner' || role === 'admin')
}

/** Roles the viewer may hand out (mirrors the server: only owners mint owners). */
export function assignableRoles(viewerRole: UiOrganizationRole | null | undefined): UiOrganizationRole[] {
  if (viewerRole === 'owner') return ['owner', 'admin', 'member', 'viewer']
  if (viewerRole === 'admin') return ['admin', 'member', 'viewer']
  return []
}

/** Whether the viewer sees role/remove controls on a member row (not their own). */
export function canEditMember(viewerRole: UiOrganizationRole | null | undefined, targetRole: UiOrganizationRole, isSelf: boolean): boolean {
  if (isSelf) return false
  if (viewerRole === 'owner') return true
  return viewerRole === 'admin' && targetRole !== 'owner'
}

/** "Leave" is hidden for the only owner; the server refuses it anyway. */
export function canLeaveOrganization(
  viewerRole: UiOrganizationRole | null | undefined,
  members: ReadonlyArray<{ role: UiOrganizationRole; pending: boolean }>,
): boolean {
  if (viewerRole !== 'owner') return true
  return members.filter(member => member.role === 'owner' && !member.pending).length > 1
}

/** One invite box: an @ means email, anything else is a saved contact name. */
export function inviteBody(value: string, role: UiOrganizationRole): { email?: string; contact?: string; role: UiOrganizationRole } | null {
  const text = value.trim()
  if (!text) return null
  return text.includes('@') ? { email: text.toLowerCase(), role } : { contact: text, role }
}

/** Shared calendars the viewer owns that are not in an organization yet. */
export function attachableCalendars<T extends { role?: string | null; organization_id?: string | null }>(calendars: readonly T[]): T[] {
  return calendars.filter(calendar => calendar.role === 'owner' && !calendar.organization_id)
}

/** The small label shown next to an organization calendar's name, or null. */
export function organizationCalendarLabel(calendar: { organization_id?: string | null; organization_name?: string | null }): string | null {
  if (!calendar.organization_id) return null
  return calendar.organization_name?.trim() || 'Organization'
}

export type InviteContact = { id: string; name: string | null; email: string | null }

/**
 * Contacts to suggest while typing in the invite box (ORG-011): alphabetical by
 * name, matching the start of any word in the name or the email, leaving out
 * people already in the organization. An empty box lists the first contacts.
 */
export function inviteSuggestions(
  contacts: readonly InviteContact[],
  query: string,
  memberEmails: readonly (string | null | undefined)[] = [],
  limit = 8,
): InviteContact[] {
  const q = query.trim().toLowerCase()
  const taken = new Set(memberEmails.filter(Boolean).map(email => String(email).toLowerCase()))
  const label = (c: InviteContact) => (c.name || c.email || '').trim()
  return contacts
    .filter(c => label(c) && !(c.email && taken.has(c.email.toLowerCase())))
    .filter(c => {
      if (!q) return true
      const name = (c.name ?? '').toLowerCase()
      const email = (c.email ?? '').toLowerCase()
      return name.split(/\s+/).some(word => word.startsWith(q)) || name.startsWith(q) || email.startsWith(q)
    })
    .sort((a, b) => label(a).localeCompare(label(b), undefined, { sensitivity: 'base' }))
    .slice(0, limit)
}

/** What a picked suggestion puts in the invite box: the email when saved (exact), else the name. */
export function inviteValueForContact(contact: InviteContact): string {
  return contact.email?.trim() || contact.name?.trim() || ''
}
