export type MeetingsQuery = {
  limit: number
  page: number
  offset: number
  to: number
  statuses: string[] | null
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

  return {
    limit,
    page,
    offset,
    to: offset + limit - 1,
    statuses: statuses && statuses.length > 0 ? statuses : null,
  }
}
