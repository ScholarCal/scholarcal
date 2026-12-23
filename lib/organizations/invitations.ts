import { createHash, randomBytes } from 'node:crypto'
import { OrganizationAccess, OrganizationError, OrganizationUserDirectory, type OrganizationDb, type OrganizationRole } from './core'
import { OrganizationCalendars } from './calendars'
import { sendInvitationEmail } from './invitationEmail'
import { enqueueOrganizationInvite } from './invites'

type Invitation = {
  id: string; organization_id: string; email: string; invitee_id: string | null
  role: OrganizationRole; token_hash: string; expires_at: string; send_count: number
  created_at: string; last_sent_at: string | null
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const missing = () => new OrganizationError('INVITATION_NOT_FOUND', 'This invitation is invalid, revoked or already used.')
const expired = () => new OrganizationError('INVITATION_EXPIRED', 'This invitation expired. Ask an organization admin to resend it.')

function check(error: { message: string } | null) {
  if (error?.message.includes('organization_invite_rate_limit')) {
    throw new OrganizationError('INVITE_RATE_LIMIT', 'Invitation limit reached. Wait before inviting again.')
  }
  if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
}

export class Invitations {
  private access: OrganizationAccess
  private users: OrganizationUserDirectory
  constructor(private db: OrganizationDb, private now: () => Date = () => new Date()) {
    this.access = new OrganizationAccess(db)
    this.users = new OrganizationUserDirectory(db)
  }

  private async open(filters: Record<string, string>): Promise<Invitation | null> {
    let query = this.db.from('organization_invitations').select('*').is('accepted_at', null).is('revoked_at', null)
    for (const [key, value] of Object.entries(filters)) query = query.eq(key, value)
    const { data, error } = await query.maybeSingle()
    check(error)
    return data
  }

  // The trigger mirrors this conditional write to organization_members atomically.
  private async write(current: Invitation | null, patch: Record<string, unknown>): Promise<Invitation> {
    const table = this.db.from('organization_invitations')
    const query = current ? table.update(patch).eq('id', current.id).eq('token_hash', current.token_hash)
      .eq('role', current.role).is('accepted_at', null).is('revoked_at', null) : table.insert(patch)
    const { data, error } = await query.select('*').maybeSingle()
    check(error)
    if (!data) throw missing()
    return data
  }

  async issue(actor: string, org: string, email: string, user: string | null, role: OrganizationRole, resend?: Invitation) {
    const manager = await this.access.requireManager(actor, org)
    const current = resend ?? await this.open({ organization_id: org, email })
    if (manager.role !== 'owner' && (role === 'owner' || current?.role === 'owner')) {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only owners can manage owner invitations')
    }
    if (user === actor) throw new OrganizationError('CANNOT_INVITE_SELF', 'You are already in this organization')
    if (user && (await this.access.membership(user, org))?.accepted_at) {
      throw new OrganizationError('ALREADY_MEMBER', `${email} is already a member of this organization`)
    }
    if (user && role === 'viewer') await this.assertViewerEligible(org, user)
    const organization = await this.access.organization(org)
    const inviter = (await this.users.describe([actor])).get(actor)?.name ?? 'A teammate'
    const token = randomBytes(32).toString('hex')
    const send = !current || !!resend
    const row = await this.write(current, {
      role, invitee_id: user,
      ...(send ? { organization_id: org, email, invited_by: actor, token_hash: hash(token),
        expires_at: new Date(this.now().getTime() + 7 * 86400000).toISOString() } : {}),
    })
    let notified = false
    if (user) {
      try {
        await enqueueOrganizationInvite(this.db, { organizationId: org, organizationName: organization.name,
          invitationId: row.id, inviteeUserId: user, inviterName: inviter, role }, this.now())
        notified = true
      } catch { console.error('[organizations.invite.notify_failed]', { organizationId: org }) }
    }
    if (send) {
      try {
        await sendInvitationEmail({ email, inviter, organization: organization.name, role, token,
          expires: row.expires_at, signup: !user })
      } catch {
        throw new OrganizationError('INVITE_EMAIL_FAILED', 'Invitation saved but email delivery failed. Use Resend to retry.')
      }
      const { error } = await this.db.from('organization_invitations')
        .update({ last_sent_at: this.now().toISOString(), send_count: row.send_count + 1 })
        .eq('id', row.id).eq('token_hash', row.token_hash)
      check(error)
    }
    const profile = user ? (await this.users.describe([user])).get(user) : null
    return { created: !current, notified, invitation_id: row.id, email_sent: send,
      member: { user_id: user, name: profile?.name ?? null, email, role, pending: true,
        invited_at: row.created_at, accepted_at: null } }
  }

  async manage(actor: string, org: string, id: string, action: 'resend' | 'revoke') {
    const manager = await this.access.requireManager(actor, org)
    const row = await this.open({ organization_id: org, id })
    if (!row) throw missing()
    if (row.role === 'owner' && manager.role !== 'owner') throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only owners can manage owner invitations')
    if (action === 'resend') return this.issue(actor, org, row.email, await this.users.findUserIdByEmail(row.email), row.role, row)
    await this.write(row, { revoked_at: this.now().toISOString() })
    return { revoked: true }
  }

  async updatePending(org: string, user: string, role?: OrganizationRole) {
    const row = await this.open({ organization_id: org, invitee_id: user })
    if (!row) throw missing()
    await this.write(row, role ? { role } : { revoked_at: this.now().toISOString() })
  }

  private async assertViewerEligible(org: string, user: string) {
    const calendars = await new OrganizationCalendars(this.db, this.now).list(org)
    if (calendars.some(calendar => calendar.owner_id === user)) {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Transfer calendar ownership before joining as Read-only.')
    }
  }

  async available(token: string) {
    const row = await this.open({ token_hash: hash(token) })
    return !!row && Date.parse(row.expires_at) > this.now().getTime()
  }

  async respond(user: string, action: 'preview' | 'accept' | 'decline', target: { token: string } | { organization_id: string }) {
    const row = await this.open('token' in target ? { token_hash: hash(target.token) } : { ...target, invitee_id: user })
    if (!row) throw missing()
    if (Date.parse(row.expires_at) <= this.now().getTime() && action !== 'decline') throw expired()
    const account = (await this.users.describe([user])).get(user)
    const matches = account?.email?.toLowerCase() === row.email
    if (action === 'preview') return { email: row.email, matches, role: row.role,
      organization: (await this.access.organization(row.organization_id)).name }
    if (!matches) throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Sign in with the invited email address.')
    if (action === 'decline') {
      await this.write(row, { revoked_at: this.now().toISOString() })
      return { declined: true }
    }
    if (row.role === 'viewer') await this.assertViewerEligible(row.organization_id, user)
    await this.write(row, { accepted_at: this.now().toISOString(), accepted_by: user, invitee_id: user })
    await new OrganizationCalendars(this.db, this.now).syncMember(row.organization_id, user)
    return { accepted: true }
  }
}
