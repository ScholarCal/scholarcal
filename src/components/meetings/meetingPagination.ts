const ACTIVE_MEETING_STATUSES = 'recording,processing,completed'

export function buildMeetingsQuery({
  limit,
  page,
  hideFailed,
  organizationId,
}: {
  limit: number
  page: number
  hideFailed?: boolean
  /** ORG-008: only meetings tagged with this organization. */
  organizationId?: string | null
}): string {
  const params = new URLSearchParams({
    limit: String(limit),
    page: String(page),
  })
  if (hideFailed) params.set('status', ACTIVE_MEETING_STATUSES)
  if (organizationId) params.set('organization_id', organizationId)
  return params.toString()
}

export function shouldShowMoreMeetings(loadedCount: number, totalCount: number | null | undefined): boolean {
  return typeof totalCount === 'number' && loadedCount < totalCount
}
