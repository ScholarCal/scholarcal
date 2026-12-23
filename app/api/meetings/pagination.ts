export type MeetingsQuery = {
  limit: number
  page: number
  offset: number
  to: number
  statuses: string[] | null
  /** ORG-008: undefined = no filter; null = an invalid id was given. */
  organizationId?: string | null
}

function parsePositiveInt(value: string | null, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function parseMeetingsQuery(searchParams: URLSearchParams): MeetingsQuery {
  const limit = Math.max(1, Math.min(100, parsePositiveInt(searchParams.get('limit'), 20)))
  const page = Math.max(1, parsePositiveInt(searchParams.get('page'), 1))
  const offset = (page - 1) * limit
  const statusParam = searchParams.get('status')
  const statuses = statusParam
    ? statusParam.split(',').map((status) => status.trim()).filter(Boolean)
    : null

  const orgParam = searchParams.get('organization_id')
  const organizationId = orgParam
    ? (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgParam) ? orgParam : null)
    : undefined

  return {
    ...(organizationId !== undefined ? { organizationId } : {}),
    limit,
    page,
    offset,
    to: offset + limit - 1,
    statuses: statuses && statuses.length > 0 ? statuses : null,
  }
}
