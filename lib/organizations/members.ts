import { resolveContact } from '@/lib/contacts/resolve'
import { OrganizationCalendars } from './calendars'
import {
  OrganizationAccess,
  OrganizationError,
  OrganizationUserDirectory,
  type OrganizationDb,
  type OrganizationMemberRow,
  type OrganizationRole,
} from './core'
import { Invitations } from './invitations'
import { z } from 'zod'

export type InviteTarget = { user_id?: string; email?: string | null; contact?: string | null }
export type InviteInput = InviteTarget & { role?: OrganizationRole }
export type InviteResult = Awaited<ReturnType<Invitations['issue']>>

/**
 * Invitations, accept/decline, role changes and removal (ORG-002).
 * Calendar membership follows organization membership (ORG-003).
 */
export class OrganizationMembers {
  private readonly access: OrganizationAccess
  private readonly users: OrganizationUserDirectory
  private readonly calendars: OrganizationCalendars

  constructor(private readonly db: OrganizationDb, private readonly now: () => Date = () => new Date()) {
    this.access = new OrganizationAccess(db)
    this.users = new OrganizationUserDirectory(db)
    this.calendars = new OrganizationCalendars(db, now)
  }

  /** Resolve an email or the caller's saved contact name to a ScholarCal account id. */
  async resolveInvitee(actorId: string, target: InviteTarget): Promise<{ userId: string | null; email: string }> {
    let email = target.email?.trim().toLowerCase() || ''
    if (target.user_id) {
      email = (await this.users.describe([target.user_id])).get(target.user_id)?.email?.toLowerCase() ?? ''
      if (!email) throw new OrganizationError('USER_NOT_FOUND', 'Account has no email address')
    }
    const contact = target.contact?.trim() || ''
    if (!email && contact.includes('@')) email = contact.toLowerCase()
    if (!email) {
      if (!contact) throw new OrganizationError('VALIDATION_FAILED', 'Give the person\'s email or a saved contact name')
      // resolveContact filters contacts by the caller's user id.
      const resolution = await resolveContact(this.db, actorId, contact)
      if (!resolution.resolved) {
        const candidates = resolution.candidates ?? []
        if (candidates.length) {
          throw new OrganizationError('CONTACT_AMBIGUOUS', `More than one contact matches "${contact}". Use their email instead.`, {
            candidates: candidates.map(candidate => ({ name: candidate.name, email: candidate.email })),
          })
        }
        throw new OrganizationError('CONTACT_NOT_FOUND', `No saved contact named "${contact}". Use their email instead.`)
      }
      if (!resolution.contact.email) {
        throw new OrganizationError('CONTACT_HAS_NO_EMAIL', `Your contact "${resolution.contact.name}" has no email saved. Use their email instead.`)
      }
      email = resolution.contact.email.trim().toLowerCase()
    }
    if (!z.string().email().max(320).safeParse(email).success) throw new OrganizationError('VALIDATION_FAILED', 'Enter a valid email')
    return { userId: await this.users.findUserIdByEmail(email), email }
  }

  async invite(actorId: string, organizationId: string, input: InviteInput): Promise<InviteResult> {
    await this.access.requireManager(actorId, organizationId)
    const { userId, email } = await this.resolveInvitee(actorId, input)
    return new Invitations(this.db, this.now).issue(actorId, organizationId, email, userId, input.role ?? 'member')
  }

  async accept(userId: string, organizationId: string): Promise<OrganizationMemberRow> {
    let row = await this.access.membership(userId, organizationId)
    if (!row?.accepted_at) {
      await new Invitations(this.db, this.now).respond(userId, 'accept', { organization_id: organizationId })
      row = await this.access.membership(userId, organizationId)
    } else {
      await this.calendars.syncMember(organizationId, userId)
    }
    if (!row?.accepted_at) throw new OrganizationError('INVITATION_NOT_FOUND', 'Invitation unavailable')
    return row
  }

  async decline(userId: string, organizationId: string): Promise<void> {
    const row = await this.access.membership(userId, organizationId)
    if (row?.accepted_at) throw new OrganizationError('USE_LEAVE', 'You already joined; leave the organization instead')
    await new Invitations(this.db, this.now).respond(userId, 'decline', { organization_id: organizationId })
  }

  async changeRole(actorId: string, organizationId: string, targetUserId: string, role: OrganizationRole): Promise<OrganizationMemberRow> {
    const actor = await this.access.requireManager(actorId, organizationId)
    const target = await this.access.membership(targetUserId, organizationId)
    if (!target) throw new OrganizationError('MEMBER_NOT_FOUND', 'That person is not in this organization')
    if (actor.role !== 'owner' && (target.role === 'owner' || role === 'owner')) {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only owners can change an owner or make someone an owner')
    }
    if (!target.accepted_at) {
      await new Invitations(this.db, this.now).updatePending(organizationId, targetUserId, role)
      return { ...target, role }
    }
    if (role === 'viewer' && (await this.calendars.list(organizationId)).some(c => c.owner_id === targetUserId)) {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Transfer calendar ownership before making this person Read-only.')
    }
    if (target.role === role) {
      await this.calendars.syncMember(organizationId, targetUserId)
      return target
    }
    if (target.role === 'owner' && target.accepted_at) {
      const owners = await this.access.acceptedOwners(organizationId)
      if (owners.length <= 1) {
        throw new OrganizationError('LAST_OWNER', 'An organization needs at least one owner. Make someone else an owner first.')
      }
    }
    const { error } = await this.db
      .from('organization_members')
      .update({ role })
      .eq('organization_id', organizationId)
      .eq('user_id', targetUserId)
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    await this.calendars.syncMember(organizationId, targetUserId)
    if (target.role === 'owner') await this.reassignOwnerId(organizationId, targetUserId)
    return { ...target, role }
  }

  /**
   * Remove a member or cancel a pending invitation. When the actor removes
   * themselves this is "leave" (or "decline" for a pending invite). The last
   * owner can neither leave nor be removed.
   */
  async remove(actorId: string, organizationId: string, targetUserId: string): Promise<void> {
    const target = await this.access.membership(targetUserId, organizationId)
    if (actorId === targetUserId) {
      if (!target) throw new OrganizationError('ORGANIZATION_NOT_FOUND', 'Organization not found')
      if (!target.accepted_at) return this.decline(actorId, organizationId)
    } else {
      const actor = await this.access.requireManager(actorId, organizationId)
      if (!target) throw new OrganizationError('MEMBER_NOT_FOUND', 'That person is not in this organization')
      if (target.role === 'owner' && actor.role !== 'owner') {
        throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only owners can remove an owner')
      }
    }
    if (!target.accepted_at) return new Invitations(this.db, this.now).updatePending(organizationId, targetUserId)
    if (target.role === 'owner' && target.accepted_at) {
      const owners = await this.access.acceptedOwners(organizationId)
      if (owners.length <= 1) {
        throw new OrganizationError(
          'LAST_OWNER',
          'The last owner cannot leave. Make someone else an owner first, or delete the organization.',
        )
      }
    }
    const { error } = await this.db
      .from('organization_members')
      .delete()
      .eq('organization_id', organizationId)
      .eq('user_id', targetUserId)
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    if (target.accepted_at) await this.calendars.removeMember(organizationId, targetUserId)
    if (target.role === 'owner') await this.reassignOwnerId(organizationId, targetUserId)
  }

  /** Keep organizations.owner_id pointing at a current owner. */
  private async reassignOwnerId(organizationId: string, formerOwnerId: string): Promise<void> {
    const organization = await this.access.organization(organizationId)
    if (organization.owner_id !== formerOwnerId) return
    const next = (await this.access.acceptedOwners(organizationId)).find(id => id !== formerOwnerId)
    if (!next) return
    const { error } = await this.db
      .from('organizations')
      .update({ owner_id: next, updated_at: this.now().toISOString() })
      .eq('id', organizationId)
      .eq('owner_id', formerOwnerId)
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
  }
}
