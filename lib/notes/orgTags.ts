import { z } from 'zod'

/**
 * Organization tags on notes and meetings (ORG-007, ORG-008).
 *
 * A tag is only allowed for an organization the caller is an ACCEPTED member
 * of. Every read filters by the caller explicitly, so these helpers are safe on
 * the service-role client (public API) as well as a session client.
 */

export type OrganizationOption = { id: string; name: string }

export type OrgTagErrorCode = 'ORG_NOT_MEMBER' | 'MEETING_NOT_FOUND' | 'ORG_TAG_STORAGE_FAILED'

export class OrgTagError extends Error {
  constructor(public readonly code: OrgTagErrorCode, message: string, public readonly status: number) {
    super(message)
    this.name = 'OrgTagError'
  }
}

export const organizationIdSchema = z.string().uuid()

export async function isAcceptedOrganizationMember(db: any, userId: string, organizationId: string): Promise<boolean> {
  if (!userId || !organizationId) return false
  const { data, error } = await db
    .from('organization_members')
    .select('organization_id')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .not('accepted_at', 'is', null)
    .maybeSingle()
  if (error) throw new OrgTagError('ORG_TAG_STORAGE_FAILED', 'Could not check the organization', 500)
  return Boolean(data)
}

/** Throws ORG_NOT_MEMBER (403) unless the caller may tag with this organization; null (clear) is always allowed. */
export async function assertCanTagOrganization(db: any, userId: string, organizationId: string | null | undefined): Promise<void> {
  if (!organizationId) return
  if (!(await isAcceptedOrganizationMember(db, userId, organizationId))) {
    throw new OrgTagError('ORG_NOT_MEMBER', 'You can only tag an organization you belong to', 403)
  }
}

export async function listMemberOrganizationIds(db: any, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .not('accepted_at', 'is', null)
  if (error) throw new OrgTagError('ORG_TAG_STORAGE_FAILED', 'Could not load organizations', 500)
  return [...new Set(((data ?? []) as Array<{ organization_id: string }>).map((row) => row.organization_id))]
}

/** Organizations the caller can tag notes and meetings with (accepted memberships only). */
export async function listMemberOrganizations(db: any, userId: string): Promise<OrganizationOption[]> {
  const ids = await listMemberOrganizationIds(db, userId)
  if (ids.length === 0) return []
  const { data, error } = await db.from('organizations').select('id,name').in('id', ids)
  if (error) throw new OrgTagError('ORG_TAG_STORAGE_FAILED', 'Could not load organizations', 500)
  return ((data ?? []) as OrganizationOption[])
    .map((row) => ({ id: row.id, name: row.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const meetingOrganizationPatchSchema = z.object({
  organization_id: organizationIdSchema.nullable(),
}).strict()

/**
 * Tag (or clear) the caller's own meeting. Tagging shares nothing: the
 * transcript, summary and recording stay private to the owner (ORG-008).
 */
export async function setMeetingOrganization(
  db: any,
  userId: string,
  meetingId: string,
  organizationId: string | null,
): Promise<{ id: string; organization_id: string | null }> {
  await assertCanTagOrganization(db, userId, organizationId)
  const { data, error } = await db
    .from('meeting_sessions')
    .update({ organization_id: organizationId })
    .eq('id', meetingId)
    .eq('user_id', userId)
    .select('id,organization_id')
    .maybeSingle()
  if (error) throw new OrgTagError('ORG_TAG_STORAGE_FAILED', 'Could not tag the meeting', 500)
  if (!data) throw new OrgTagError('MEETING_NOT_FOUND', 'Meeting not found', 404)
  return data as { id: string; organization_id: string | null }
}

/** `?organization_id=` on list endpoints: undefined when absent, null when invalid. */
export function parseOrganizationFilter(value: string | null | undefined): string | undefined | null {
  if (value === null || value === undefined || value === '') return undefined
  const parsed = organizationIdSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
