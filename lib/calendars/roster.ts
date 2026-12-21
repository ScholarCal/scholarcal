/**
 * Shapes the raw roster rows from `get_shared_calendar_members` into what a
 * member list should actually show.
 *
 * Pure, and separate from the route, because the interesting logic here is
 * presentational judgement rather than data access: which pending invitations
 * are dangerous, and which row is "you". Keeping it out of the handler means it
 * can be tested without a database or a session.
 */

export type RosterRole = 'owner' | 'editor' | 'viewer'

export type RosterMember = {
  kind: 'member'
  userId: string
  email: string
  role: RosterRole
  isOwner: boolean
  isSelf: boolean
  acceptedAt: string | null
}

export type RosterInvitation = {
  kind: 'invitation'
  /** Needed to revoke it; the roster is the only place an id is exposed. */
  id: string
  /** Null when the invite was created as an open link with no address bound. */
  email: string | null
  role: RosterRole
  expiresAt: string | null
  /**
   * True when the invitation is an unbound link, i.e. redeemable by whichever
   * account happens to open it. This is how a Hide My Email relay account once
   * took an editor seat that was meant for someone else, so the roster calls it
   * out rather than rendering a blank row.
   */
  isOpenLink: boolean
}

export type CalendarRoster = {
  members: RosterMember[]
  invitations: RosterInvitation[]
  /** Owner-only data was returned, so the viewer is the owner. */
  viewerIsOwner: boolean
  openLinkCount: number
}

type RawRosterRow = {
  member_kind?: string | null
  user_id?: string | null
  email?: string | null
  role?: string | null
  is_owner?: boolean | null
  accepted_at?: string | null
  expires_at?: string | null
  invitation_id?: string | null
}

function asRole(value: string | null | undefined): RosterRole {
  return value === 'owner' || value === 'editor' ? value : 'viewer'
}

export function toCalendarRoster(
  rows: RawRosterRow[] | null | undefined,
  viewerUserId: string,
): CalendarRoster {
  const list = Array.isArray(rows) ? rows : []

  const members: RosterMember[] = list
    .filter((r) => r.member_kind === 'member')
    .map((r) => ({
      kind: 'member' as const,
      userId: String(r.user_id ?? ''),
      email: String(r.email ?? ''),
      role: asRole(r.role),
      isOwner: Boolean(r.is_owner),
      isSelf: String(r.user_id ?? '') === viewerUserId,
      acceptedAt: r.accepted_at ?? null,
    }))

  const invitations: RosterInvitation[] = list
    .filter((r) => r.member_kind === 'invitation')
    .map((r) => {
      const email = r.email ? String(r.email) : null
      return {
        kind: 'invitation' as const,
        id: String(r.invitation_id ?? ''),
        email,
        role: asRole(r.role),
        expiresAt: r.expires_at ?? null,
        isOpenLink: !email,
      }
    })

  return {
    members,
    invitations,
    // The RPC only returns invitations to the owner, so their presence is the
    // signal. A calendar with no outstanding invites falls back to the member
    // row, which is authoritative either way.
    viewerIsOwner: invitations.length > 0
      || members.some((m) => m.isSelf && m.isOwner),
    openLinkCount: invitations.filter((i) => i.isOpenLink).length,
  }
}
