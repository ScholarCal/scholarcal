const ACTIVE_MEETING_STATUSES = 'recording,processing,completed'

export function buildMeetingsQuery({
  limit,
  page,
  hideFailed,
}: {
  limit: number
  page: number
  hideFailed?: boolean
}): string {
  const params = new URLSearchParams({
    limit: String(limit),
    page: String(page),
  })
  if (hideFailed) params.set('status', ACTIVE_MEETING_STATUSES)
  return params.toString()
}

export function shouldShowMoreMeetings(loadedCount: number, totalCount: number | null | undefined): boolean {
  return typeof totalCount === 'number' && loadedCount < totalCount
}
