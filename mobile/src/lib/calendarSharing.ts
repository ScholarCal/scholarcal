/**
 * Sharing a calendar from the phone.
 *
 * The web has had this since the beginning (src/components/SharedCalendarsSidebar.tsx);
 * the app could only ever list calendars and choose which ones drew on the
 * device. So "share my work calendar with Hanna" had no answer on a phone.
 *
 * The rules live here rather than in the sheet because two of them are easy to
 * get subtly wrong and impossible to see in a screenshot: who is allowed to
 * share at all, and what to tell someone when the invitation was created but
 * the email was not sent. The second has four outcomes, and the difference
 * between them decides whether the person knows they still have to send the
 * link themselves.
 */

export type SharedCalendarRole = 'owner' | 'editor' | 'viewer'

/** The two roles an invitation can grant. Owners are made by creating. */
export type InvitableRole = 'editor' | 'viewer'

/** `delivery.status` from POST /api/calendars/[id]/invite. */
export type InviteDeliveryStatus = 'sent' | 'not_connected' | 'failed' | string | undefined

export type InviteOutcome = {
  title: string
  detail: string
  /** False when the person still has to deliver the link themselves. */
  delivered: boolean
}

/**
 * Only an owner may invite.
 *
 * Editors can write events, which is not the same as deciding who else gets to
 * see them. The web gates the share control the same way.
 */
export function canShareCalendar(role: SharedCalendarRole | null | undefined): boolean {
  return role === 'owner'
}

export function roleLabel(role: InvitableRole): string {
  return role === 'editor' ? 'editor' : 'viewer'
}

/** "an editor" / "a viewer", so the sentence below reads properly. */
export function roleWithArticle(role: InvitableRole): string {
  return role === 'editor' ? 'an editor' : 'a viewer'
}

export function describeRole(role: InvitableRole): string {
  return role === 'editor'
    ? 'Can add and change events'
    : 'Can see events, but not change them'
}

/**
 * Rejects an address before spending a round trip.
 *
 * Deliberately permissive — the server validates properly with zod. This only
 * catches the obvious typo so the person is told immediately rather than after
 * a request and a generic failure.
 */
export function looksLikeEmail(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed || /\s/.test(trimmed)) return false
  return /^[^@]+@[^@.]+\.[^@]+$/.test(trimmed)
}

/**
 * What to say once the invitation exists.
 *
 * The invitation is created either way; only delivery varies. Saying "invited"
 * when nothing was sent would leave someone waiting for a reply that cannot
 * come, so every undelivered case says the link was copied and that they need
 * to send it.
 */
export function inviteOutcome(options: {
  email: string | null
  role: InvitableRole
  delivery: InviteDeliveryStatus
  linkCopied: boolean
}): InviteOutcome {
  const { email, role, delivery, linkCopied } = options
  const label = roleLabel(role)
  const copied = linkCopied ? ' The link was copied.' : ''

  if (!email) {
    return {
      title: 'Invitation link created',
      detail: `A one-time ${label} link is ready to share.${copied}`,
      delivered: false,
    }
  }

  if (delivery === 'sent') {
    return {
      title: 'Invitation emailed',
      detail: `${email} was invited as ${roleWithArticle(role)}.${copied}`,
      delivered: true,
    }
  }

  if (delivery === 'not_connected') {
    return {
      title: 'Invitation link created',
      detail: `Connect Gmail or Outlook to email invitations. Send ${email} the ${label} link yourself.${copied}`,
      delivered: false,
    }
  }

  if (delivery === 'failed') {
    return {
      title: 'Invitation link created',
      detail: `Email delivery failed. Send ${email} the ${label} link yourself.${copied}`,
      delivered: false,
    }
  }

  return {
    title: 'Invitation link created',
    detail: `A one-time ${label} invitation for ${email} was created.${copied}`,
    delivered: false,
  }
}

/** A row of `GET /api/calendars/[id]/members`, as lib/calendars/roster.ts shapes it. */
export type RosterEntry =
  | { kind: 'member'; userId: string; email: string; role: string; isOwner?: boolean; isSelf?: boolean; acceptedAt?: string | null }
  | { kind: 'invitation'; id: string; email: string | null; role: string; isOpenLink?: boolean }

/**
 * Whether the viewer may remove this person or change what they may do.
 *
 * Only an owner manages a roster, and the owner is not manageable even by
 * themselves: a calendar with no owner has nobody who can administer it, and
 * deleting the calendar is what leaving it entirely actually means.
 */
export function canManageMember(
  viewerRole: SharedCalendarRole | null | undefined,
  entry: RosterEntry,
): boolean {
  if (!canShareCalendar(viewerRole)) return false
  return entry.kind === 'invitation' || !entry.isOwner
}

/**
 * How one roster row reads.
 *
 * An unbound link invitation is named as such rather than rendered blank: it
 * is redeemable by whoever opens it, which is how a relay address once took a
 * seat meant for someone else. `lib/calendars/roster.ts` flags it for exactly
 * that reason and the phone must not quietly drop the warning.
 */
export function rosterEntryLabel(entry: RosterEntry): { title: string; detail: string } {
  if (entry.kind === 'invitation') {
    const title = entry.email?.trim() || 'Anyone with the link'
    const detail = entry.isOpenLink
      ? `${entry.role} · open link, not yet claimed`
      : `${entry.role} · invited`
    return { title, detail }
  }

  const title = entry.email?.trim() || 'Member'
  const suffix = entry.isSelf ? ' · you' : ''
  // A member row with no acceptedAt has been added but has not opened it.
  const detail = entry.acceptedAt ? `${entry.role}${suffix}` : `${entry.role} · invited${suffix}`
  return { title, detail }
}
