import { OrganizationAccess, OrganizationError, type OrganizationCalendarView, type OrganizationDb } from './core'

/**
 * Organization calendars (ORG-003).
 *
 * A shared calendar with organization_id set is an organization calendar.
 * Every ACCEPTED member of that organization is a viewer or editor of it in
 * shared_calendar_members; the calendar's owner keeps `owner`. The sync runs
 * on accept, on removal/leave and on attach.
 */
export class OrganizationCalendars {
  private readonly access: OrganizationAccess

  constructor(private readonly db: OrganizationDb, private readonly now: () => Date = () => new Date()) {
    this.access = new OrganizationAccess(db)
  }

  async list(organizationId: string): Promise<OrganizationCalendarView[]> {
    const { data, error } = await this.db
      .from('shared_calendars')
      .select('id,name,color,description,owner_id')
      .eq('organization_id', organizationId)
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    return ((data ?? []) as OrganizationCalendarView[]).map(row => ({
      id: row.id,
      name: row.name,
      color: row.color ?? null,
      description: row.description ?? null,
      owner_id: row.owner_id,
    }))
  }

  /** Calendars of an organization the caller is an accepted member of. */
  async listForMember(userId: string, organizationId: string): Promise<OrganizationCalendarView[]> {
    await this.access.requireMember(userId, organizationId)
    return this.list(organizationId)
  }

  /** Throws unless the caller may put calendars in this organization (owner/admin). */
  async assertCanAttach(userId: string, organizationId: string): Promise<void> {
    await this.access.requireManager(userId, organizationId)
  }

  /**
   * Attach a calendar the caller owns to an organization they manage, then
   * grant every accepted member access of it. Attaching to the same
   * organization again is a no-op re-sync.
   */
  async attach(userId: string, organizationId: string, calendarId: string): Promise<OrganizationCalendarView> {
    await this.access.requireManager(userId, organizationId)
    const { data: calendar, error } = await this.db
      .from('shared_calendars')
      .select('id,name,color,description,owner_id,organization_id')
      .eq('id', calendarId)
      .maybeSingle()
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    if (!calendar) throw new OrganizationError('CALENDAR_NOT_FOUND', 'Calendar not found')
    if (calendar.owner_id !== userId) {
      throw new OrganizationError('CALENDAR_NOT_OWNED', 'Only the calendar\'s owner can add it to an organization')
    }
    if (calendar.organization_id && calendar.organization_id !== organizationId) {
      throw new OrganizationError('CALENDAR_IN_OTHER_ORGANIZATION', 'This calendar already belongs to another organization')
    }
    if (calendar.organization_id !== organizationId) {
      const { error: updateError } = await this.db
        .from('shared_calendars')
        .update({ organization_id: organizationId, updated_at: this.now().toISOString() })
        .eq('id', calendarId)
        .eq('owner_id', userId)
      if (updateError) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', updateError.message)
    }
    const members = await this.access.acceptedMemberIds(organizationId)
    for (const memberId of members) await this.grantAccess(calendarId, calendar.owner_id, memberId, organizationId)
    return {
      id: calendar.id,
      name: calendar.name,
      color: calendar.color ?? null,
      description: calendar.description ?? null,
      owner_id: calendar.owner_id,
    }
  }

  /** A member just accepted: sync their role on every organization calendar. */
  async syncMember(organizationId: string, userId: string): Promise<void> {
    for (const calendar of await this.list(organizationId)) {
      await this.grantAccess(calendar.id, calendar.owner_id, userId, organizationId)
    }
  }

  /**
   * A member left or was removed: drop their membership of the organization's
   * calendars, except calendars they own.
   */
  async removeMember(organizationId: string, userId: string): Promise<void> {
    for (const calendar of await this.list(organizationId)) {
      if (calendar.owner_id === userId) continue
      const { error } = await this.db
        .from('shared_calendar_members')
        .delete()
        .eq('calendar_id', calendar.id)
        .eq('user_id', userId)
        .neq('role', 'owner')
      if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    }
  }

  private async grantAccess(calendarId: string, calendarOwnerId: string, userId: string, organizationId: string): Promise<void> {
    const member = await this.access.requireMember(userId, organizationId)
    const role = member.role === 'viewer' ? 'viewer' : 'editor'
    if (userId === calendarOwnerId) return
    const { data: existing, error } = await this.db
      .from('shared_calendar_members')
      .select('calendar_id,user_id,role,accepted_at')
      .eq('calendar_id', calendarId)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error.message)
    const acceptedAt = this.now().toISOString()
    if (!existing) {
      const { error: insertError } = await this.db.from('shared_calendar_members').insert({
        calendar_id: calendarId,
        user_id: userId,
        role,
        accepted_at: acceptedAt,
        can_view_owner_calendar: false,
      })
      // A concurrent sync may have inserted the same row first.
      if (insertError && insertError.code !== '23505') throw new OrganizationError('ORGANIZATION_WRITE_FAILED', insertError.message)
      return
    }
    if (existing.role === 'owner') return
    if (existing.role === role && existing.accepted_at) return
    const { error: updateError } = await this.db
      .from('shared_calendar_members')
      .update({ role, accepted_at: existing.accepted_at ?? acceptedAt })
      .eq('calendar_id', calendarId)
      .eq('user_id', userId)
      .neq('role', 'owner')
    if (updateError) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', updateError.message)
  }
}
