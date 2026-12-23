/**
 * Organizations core (ORG-002, docs/spec/organizations.md).
 *
 * Every write runs with the service-role client after an explicit permission
 * check here; RLS only grants reads. Because the client bypasses RLS, every
 * query is filtered by the caller's user id or by an organization the caller
 * was just checked against (API-001).
 */

export type OrganizationRole = 'owner' | 'admin' | 'member' | 'viewer'
export const ORGANIZATION_ROLES: readonly OrganizationRole[] = ['owner', 'admin', 'member', 'viewer']

export type OrganizationRow = {
  id: string
  name: string
  description: string | null
  owner_id: string
  created_at?: string
  updated_at?: string
}

export type OrganizationMemberRow = {
  organization_id: string
  user_id: string
  role: OrganizationRole
  invited_by: string | null
  invited_at?: string | null
  accepted_at: string | null
}

export type OrganizationSummary = {
  id: string
  name: string
  description: string | null
  role: OrganizationRole
  /** True while the caller's invitation is waiting for accept/decline. */
  pending: boolean
  member_count: number
  invited_by: string | null
  created_at: string | null
}

export type OrganizationMemberView = {
  user_id: string
  name: string | null
  email: string | null
  role: OrganizationRole
  pending: boolean
  invited_at: string | null
  accepted_at: string | null
}

export type OrganizationCalendarView = {
  id: string
  name: string
  color: string | null
  description: string | null
  owner_id: string
}

export type OrganizationDetail = {
  organization: OrganizationRow
  /** The caller's user id, so a client can find its own member row. */
  my_user_id: string
  my_role: OrganizationRole
  my_pending: boolean
  invitations: { id: string; email: string; role: OrganizationRole; last_sent_at: string | null; expires_at: string }[]
  members: OrganizationMemberView[]
  calendars: OrganizationCalendarView[]
}

export type OrganizationErrorCode =
  | 'INVITATION_EXPIRED' | 'INVITE_RATE_LIMIT' | 'INVITE_EMAIL_FAILED'
  | 'VALIDATION_FAILED'
  | 'ORGANIZATION_NOT_FOUND'
  | 'ORGANIZATION_FORBIDDEN'
  | 'INVITATION_NOT_FOUND'
  | 'ALREADY_MEMBER'
  | 'CANNOT_INVITE_SELF'
  | 'USER_NOT_FOUND'
  | 'CONTACT_NOT_FOUND'
  | 'CONTACT_AMBIGUOUS'
  | 'CONTACT_HAS_NO_EMAIL'
  | 'MEMBER_NOT_FOUND'
  | 'LAST_OWNER'
  | 'USE_LEAVE'
  | 'CALENDAR_NOT_FOUND'
  | 'CALENDAR_NOT_OWNED'
  | 'CALENDAR_IN_OTHER_ORGANIZATION'
  | 'ORGANIZATION_WRITE_FAILED'

const STATUS: Record<OrganizationErrorCode, number> = {
  INVITATION_EXPIRED: 410, INVITE_RATE_LIMIT: 429, INVITE_EMAIL_FAILED: 502,
  VALIDATION_FAILED: 400,
  ORGANIZATION_NOT_FOUND: 404,
  ORGANIZATION_FORBIDDEN: 403,
  INVITATION_NOT_FOUND: 404,
  ALREADY_MEMBER: 409,
  CANNOT_INVITE_SELF: 400,
  USER_NOT_FOUND: 404,
  CONTACT_NOT_FOUND: 404,
  CONTACT_AMBIGUOUS: 409,
  CONTACT_HAS_NO_EMAIL: 422,
  MEMBER_NOT_FOUND: 404,
  LAST_OWNER: 409,
  USE_LEAVE: 409,
  CALENDAR_NOT_FOUND: 404,
  CALENDAR_NOT_OWNED: 403,
  CALENDAR_IN_OTHER_ORGANIZATION: 409,
  ORGANIZATION_WRITE_FAILED: 500,
}

export class OrganizationError extends Error {
  readonly status: number
  constructor(
    readonly code: OrganizationErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'OrganizationError'
    this.status = STATUS[code]
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OrganizationDb = any

function writeFailed(error: { message?: string } | null | undefined, fallback: string): never {
  throw new OrganizationError('ORGANIZATION_WRITE_FAILED', error?.message || fallback)
}

export function isManagerRole(role: OrganizationRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin'
}

/** Display name from auth metadata, falling back to the email's local part. */
export function displayNameFromAuthUser(user: { email?: string | null; user_metadata?: Record<string, unknown> | null } | null | undefined): string | null {
  if (!user) return null
  const metadata = user.user_metadata ?? {}
  for (const key of ['full_name', 'name', 'display_name']) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return user.email ? user.email.split('@')[0] : null
}

/** Looks up ScholarCal accounts. Server-only: uses the admin auth API. */
export class OrganizationUserDirectory {
  constructor(private readonly db: OrganizationDb) {}

  async findUserIdByEmail(email: string): Promise<string | null> {
    const { data, error } = await this.db.rpc('get_supabase_user_id_by_email', { p_email: email.trim().toLowerCase() })
    if (error) throw new OrganizationError('ORGANIZATION_WRITE_FAILED', 'Account lookup failed')
    return typeof data === 'string' && data ? data : null
  }

  async describe(userIds: string[]): Promise<Map<string, { name: string | null; email: string | null }>> {
    const out = new Map<string, { name: string | null; email: string | null }>()
    for (const id of [...new Set(userIds)]) {
      try {
        const { data } = await this.db.auth.admin.getUserById(id)
        const user = data?.user ?? null
        out.set(id, { name: displayNameFromAuthUser(user), email: user?.email ?? null })
      } catch {
        out.set(id, { name: null, email: null })
      }
    }
    return out
  }
}

/** Membership reads and the permission checks every write starts with. */
export class OrganizationAccess {
  constructor(private readonly db: OrganizationDb) {}

  async membership(userId: string, organizationId: string): Promise<OrganizationMemberRow | null> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('organization_id,user_id,role,invited_by,invited_at,accepted_at')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) writeFailed(error, 'Membership lookup failed')
    return (data as OrganizationMemberRow | null) ?? null
  }

  /** Accepted member. Non-members and pending invitees get a 404 so ids do not leak. */
  async requireMember(userId: string, organizationId: string): Promise<OrganizationMemberRow> {
    const row = await this.membership(userId, organizationId)
    if (!row || !row.accepted_at) {
      throw new OrganizationError('ORGANIZATION_NOT_FOUND', 'Organization not found')
    }
    return row
  }

  /** Accepted owner or admin. */
  async requireManager(userId: string, organizationId: string): Promise<OrganizationMemberRow> {
    const row = await this.requireMember(userId, organizationId)
    if (!isManagerRole(row.role)) {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only organization owners and admins can do this')
    }
    return row
  }

  async requireOwner(userId: string, organizationId: string): Promise<OrganizationMemberRow> {
    const row = await this.requireMember(userId, organizationId)
    if (row.role !== 'owner') {
      throw new OrganizationError('ORGANIZATION_FORBIDDEN', 'Only organization owners can do this')
    }
    return row
  }

  async organization(organizationId: string): Promise<OrganizationRow> {
    const { data, error } = await this.db
      .from('organizations')
      .select('id,name,description,owner_id,created_at,updated_at')
      .eq('id', organizationId)
      .maybeSingle()
    if (error) writeFailed(error, 'Organization lookup failed')
    if (!data) throw new OrganizationError('ORGANIZATION_NOT_FOUND', 'Organization not found')
    return data as OrganizationRow
  }

  async acceptedOwners(organizationId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('user_id')
      .eq('organization_id', organizationId)
      .eq('role', 'owner')
      .not('accepted_at', 'is', null)
    if (error) writeFailed(error, 'Owner lookup failed')
    return ((data ?? []) as Array<{ user_id: string }>).map(row => row.user_id)
  }

  async acceptedMemberIds(organizationId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from('organization_members')
      .select('user_id')
      .eq('organization_id', organizationId)
      .not('accepted_at', 'is', null)
    if (error) writeFailed(error, 'Member lookup failed')
    return ((data ?? []) as Array<{ user_id: string }>).map(row => row.user_id)
  }
}

export type CreateOrganizationInput = { name: string; description?: string | null }
export type UpdateOrganizationInput = { name?: string; description?: string | null }

function cleanName(name: string): string {
  const value = name.replace(/\s+/g, ' ').trim()
  if (value.length < 1 || value.length > 80) {
    throw new OrganizationError('VALIDATION_FAILED', 'Organization name must be 1 to 80 characters')
  }
  return value
}

function cleanDescription(description: string | null | undefined): string | null {
  if (description == null) return null
  const value = description.trim()
  if (value.length > 1000) throw new OrganizationError('VALIDATION_FAILED', 'Description must be at most 1000 characters')
  return value || null
}

/** Create, list, read, rename and delete organizations. */
export class OrganizationService {
  readonly access: OrganizationAccess
  readonly users: OrganizationUserDirectory

  constructor(private readonly db: OrganizationDb, private readonly now: () => Date = () => new Date()) {
    this.access = new OrganizationAccess(db)
    this.users = new OrganizationUserDirectory(db)
  }

  async create(userId: string, input: CreateOrganizationInput): Promise<OrganizationSummary> {
    const name = cleanName(input.name)
    const description = cleanDescription(input.description)
    const { data: organization, error } = await this.db
      .from('organizations')
      .insert({ name, description, owner_id: userId })
      .select('id,name,description,owner_id,created_at,updated_at')
      .single()
    if (error || !organization) writeFailed(error, 'Organization could not be created')

    const { error: memberError } = await this.db.from('organization_members').insert({
      organization_id: organization.id,
      user_id: userId,
      role: 'owner',
      invited_by: userId,
      invited_at: this.now().toISOString(),
      accepted_at: this.now().toISOString(),
    })
    if (memberError) {
      // Never leave an ownerless organization behind.
      await this.db.from('organizations').delete().eq('id', organization.id).eq('owner_id', userId)
      writeFailed(memberError, 'Organization could not be created')
    }
    return {
      id: organization.id,
      name: organization.name,
      description: organization.description ?? null,
      role: 'owner',
      pending: false,
      member_count: 1,
      invited_by: userId,
      created_at: organization.created_at ?? null,
    }
  }

  /**
   * Agent path: idempotent by name among organizations the caller OWNS
   * (case/whitespace-insensitive), so a retried create returns the first one.
   */
  async createOrReuse(userId: string, input: CreateOrganizationInput): Promise<{ organization: OrganizationSummary; created: boolean }> {
    const key = cleanName(input.name).toLocaleLowerCase()
    const existing = (await this.list(userId))
      .find(org => !org.pending && org.role === 'owner' && org.name.replace(/\s+/g, ' ').trim().toLocaleLowerCase() === key)
    if (existing) return { organization: existing, created: false }
    return { organization: await this.create(userId, input), created: true }
  }

  /** The caller's organizations, accepted and pending (pending=true). */
  async list(userId: string): Promise<OrganizationSummary[]> {
    const { data: memberships, error } = await this.db
      .from('organization_members')
      .select('organization_id,user_id,role,invited_by,invited_at,accepted_at')
      .eq('user_id', userId)
    if (error) writeFailed(error, 'Organizations could not be loaded')
    const mine = (memberships ?? []) as OrganizationMemberRow[]
    if (mine.length === 0) return []
    const ids = mine.map(row => row.organization_id)

    const { data: organizations, error: orgError } = await this.db
      .from('organizations')
      .select('id,name,description,owner_id,created_at')
      .in('id', ids)
    if (orgError) writeFailed(orgError, 'Organizations could not be loaded')

    const { data: accepted, error: countError } = await this.db
      .from('organization_members')
      .select('organization_id')
      .in('organization_id', ids)
      .not('accepted_at', 'is', null)
    if (countError) writeFailed(countError, 'Organizations could not be loaded')
    const counts = new Map<string, number>()
    for (const row of (accepted ?? []) as Array<{ organization_id: string }>) {
      counts.set(row.organization_id, (counts.get(row.organization_id) ?? 0) + 1)
    }

    const byId = new Map(((organizations ?? []) as OrganizationRow[]).map(row => [row.id, row]))
    return mine
      .filter(row => byId.has(row.organization_id))
      .map(row => {
        const organization = byId.get(row.organization_id)!
        return {
          id: organization.id,
          name: organization.name,
          description: organization.description ?? null,
          role: row.role,
          pending: !row.accepted_at,
          member_count: counts.get(organization.id) ?? 0,
          invited_by: row.invited_by ?? null,
          created_at: organization.created_at ?? null,
        }
      })
      .sort((a, b) => Number(b.pending) - Number(a.pending) || a.name.localeCompare(b.name))
  }

  /**
   * One organization with its members and calendars. A pending invitee sees
   * the organization's name and description and their own row only.
   */
  async get(userId: string, organizationId: string): Promise<OrganizationDetail> {
    const me = await this.access.membership(userId, organizationId)
    if (!me) throw new OrganizationError('ORGANIZATION_NOT_FOUND', 'Organization not found')
    const organization = await this.access.organization(organizationId)

    let rows: OrganizationMemberRow[] = [me]
    let calendars: OrganizationCalendarView[] = []
    if (me.accepted_at) {
      const { data, error } = await this.db
        .from('organization_members')
        .select('organization_id,user_id,role,invited_by,invited_at,accepted_at')
        .eq('organization_id', organizationId)
      if (error) writeFailed(error, 'Members could not be loaded')
      rows = (data ?? []) as OrganizationMemberRow[]

      const { data: calendarRows, error: calendarError } = await this.db
        .from('shared_calendars')
        .select('id,name,color,description,owner_id')
        .eq('organization_id', organizationId)
      if (calendarError) writeFailed(calendarError, 'Calendars could not be loaded')
      calendars = ((calendarRows ?? []) as OrganizationCalendarView[]).map(row => ({
        id: row.id,
        name: row.name,
        color: row.color ?? null,
        description: row.description ?? null,
        owner_id: row.owner_id,
      }))
    }

    const profiles = await this.users.describe(rows.map(row => row.user_id))
    const rank: Record<OrganizationRole, number> = { owner: 0, admin: 1, member: 2, viewer: 3 }
    const members = rows
      .map(row => ({
        user_id: row.user_id,
        name: profiles.get(row.user_id)?.name ?? null,
        email: profiles.get(row.user_id)?.email ?? null,
        role: row.role,
        pending: !row.accepted_at,
        invited_at: row.invited_at ?? null,
        accepted_at: row.accepted_at ?? null,
      }))
      .sort((a, b) => Number(a.pending) - Number(b.pending) || rank[a.role] - rank[b.role]
        || (a.name ?? a.email ?? '').localeCompare(b.name ?? b.email ?? ''))

    let invitations: OrganizationDetail['invitations'] = []
    if (me.accepted_at && isManagerRole(me.role)) {
      const { data, error } = await this.db.from('organization_invitations')
        .select('id,email,role,last_sent_at,expires_at').eq('organization_id', organizationId)
        .is('accepted_at', null).is('revoked_at', null).order('created_at', { ascending: false })
      if (error) writeFailed(error, 'Invitations could not be loaded')
      invitations = data ?? []
    }
    return { organization, invitations, my_user_id: userId, my_role: me.role, my_pending: !me.accepted_at, members, calendars }
  }

  async update(userId: string, organizationId: string, input: UpdateOrganizationInput): Promise<OrganizationRow> {
    await this.access.requireManager(userId, organizationId)
    const patch: Record<string, unknown> = { updated_at: this.now().toISOString() }
    if (input.name !== undefined) patch.name = cleanName(input.name)
    if (input.description !== undefined) patch.description = cleanDescription(input.description)
    const { error } = await this.db.from('organizations').update(patch).eq('id', organizationId)
    if (error) writeFailed(error, 'Organization could not be updated')
    return this.access.organization(organizationId)
  }

  /**
   * Owners only. Organization calendars stay (their organization_id is
   * cleared by the foreign key) and keep their current members.
   */
  async delete(userId: string, organizationId: string): Promise<void> {
    await this.access.requireOwner(userId, organizationId)
    const { error } = await this.db.from('organizations').delete().eq('id', organizationId)
    if (error) writeFailed(error, 'Organization could not be deleted')
  }
}
