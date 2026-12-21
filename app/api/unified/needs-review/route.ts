import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type NeedsReviewRow = {
  id: string
  title: unknown
  description: string | null
  start_time: string
  end_time: string
  status: string
  updated_at: string | null
}

function hasNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isParsableTimestamp(value: unknown): value is string {
  if (!hasNonEmptyString(value)) return false
  return Number.isFinite(Date.parse(value.trim()))
}

function isNeedsReviewRow(value: unknown): value is NeedsReviewRow {
  if (!value || typeof value !== 'object') return false

  const row = value as Record<string, unknown>
  const normalizedStatus =
    typeof row.status === 'string' ? row.status.trim().toLowerCase() : ''

  return (
    hasNonEmptyString(row.id) &&
    isParsableTimestamp(row.start_time) &&
    isParsableTimestamp(row.end_time) &&
    normalizedStatus === 'needs_review'
  )
}

function parsePositiveInt(value: string | null, fallback: number): number {
  if (!value) return fallback
  const trimmed = value.trim()
  if (!/^\+?\d+$/.test(trimmed)) return fallback

  try {
    const bigintValue = BigInt(trimmed)
    if (bigintValue <= BigInt(0)) return fallback

    const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)
    if (bigintValue > maxSafe) return Number.MAX_SAFE_INTEGER

    const parsed = Number(bigintValue)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
  } catch {
    return fallback
  }
}

function normalizeCount(
  value: number | string | bigint | null | undefined,
  fallback: number
): number {
  const clampMaxSafe = (input: number): number =>
    Math.min(Math.trunc(input), Number.MAX_SAFE_INTEGER)

  if (typeof value === 'bigint') {
    if (value < BigInt(0)) return fallback
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER

    const parsed = Number(value)
    return Number.isFinite(parsed) ? clampMaxSafe(parsed) : fallback
  }

  if (typeof value === 'string') {
    const trimmed = value.trim()

    if (/^\+?(?:infinity|inf)$/i.test(trimmed)) {
      return Number.MAX_SAFE_INTEGER
    }

    if (/^\+?\d+$/.test(trimmed)) {
      try {
        const bigintValue = BigInt(trimmed)
        if (bigintValue >= BigInt(0)) {
          const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)
          return bigintValue > maxSafe ? Number.MAX_SAFE_INTEGER : Number(bigintValue)
        }
      } catch {
        // Fall through to Number parsing for odd edge cases.
      }
    }

    if (/^\+?\d+(?:\.\d*)?(?:e[+-]?\d+)?$/i.test(trimmed)) {
      const parsed = Number(trimmed)
      if (parsed === Number.POSITIVE_INFINITY) {
        return Number.MAX_SAFE_INTEGER
      }
      if (Number.isFinite(parsed) && parsed >= 0) {
        return clampMaxSafe(parsed)
      }
    }
  }

  if (typeof value === 'number') {
    if (value === Number.POSITIVE_INFINITY) {
      return Number.MAX_SAFE_INTEGER
    }
    if (Number.isFinite(value) && value >= 0) {
      return clampMaxSafe(value)
    }
  }

  return fallback
}

export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user?.id) {
      if (authError) console.error('[unified/needs-review] auth error', authError)
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const rawView = (searchParams.get('view') ?? '').trim().toLowerCase()
    const view =
      rawView === '' || rawView === 'items' || rawView === 'item' || rawView === 'lists'
        ? 'list'
        : rawView === 'counts'
          ? 'count'
          : rawView

    if (!['count', 'list'].includes(view)) {
      return NextResponse.json(
        { error: "Invalid view. Use one of: 'count', 'counts', 'list', 'lists', 'items', 'item'" },
        { status: 400 }
      )
    }

    const countQuery = supabase
      .from('user_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id as never)
      .eq('status', 'needs_review' as never)

    const { count, error: countError } = await countQuery

    if (countError) {
      console.error('[unified/needs-review] count query failed', countError)
      return NextResponse.json(
        {
          error: 'Failed to query needs_review count',
          detail: process.env.NODE_ENV !== 'production' ? countError.message : undefined,
        },
        { status: 500 }
      )
    }

    const normalizedCount = normalizeCount(count, 0)

    if (view === 'count') {
      return NextResponse.json({ count: normalizedCount })
    }

    const limit = Math.min(parsePositiveInt(searchParams.get('limit'), 50), 200)

    const { data: rows, error: listError } = await supabase
      .from('user_events')
      .select('id, title, description, start_time, end_time, status, updated_at')
      .eq('user_id', user.id as never)
      .eq('status', 'needs_review' as never)
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false, nullsFirst: false })
      .limit(limit)

    if (listError) {
      console.error('[unified/needs-review] list query failed', listError)
      return NextResponse.json(
        {
          error: 'Failed to query needs_review list',
          detail: process.env.NODE_ENV !== 'production' ? listError.message : undefined,
        },
        { status: 500 }
      )
    }

    const normalizedRows = Array.isArray(rows)
      ? (rows as unknown[]).filter(isNeedsReviewRow)
      : []

    const items = normalizedRows.map((row) => {
      const rawTitle = typeof row.title === 'string' ? row.title : ''
      const trimmedTitle = rawTitle.trim()

      const normalizedDescription =
        typeof row.description === 'string'
          ? (() => {
              const trimmed = row.description.trim()
              return trimmed.length > 0 ? trimmed : null
            })()
          : row.description === null
            ? null
            : null

      const normalizedUpdatedAt =
        typeof row.updated_at === 'string'
          ? (() => {
              const trimmed = row.updated_at.trim()
              if (trimmed.length === 0) return null

              const parsed = Date.parse(trimmed)
              return Number.isFinite(parsed) ? trimmed : null
            })()
          : row.updated_at === null
            ? null
            : null

      return {
        id: row.id.trim(),
        title: trimmedTitle.length > 0 ? trimmedTitle : 'Untitled event',
        description: normalizedDescription,
        start_time: row.start_time.trim(),
        end_time: row.end_time.trim(),
        status: 'needs_review',
        updated_at: normalizedUpdatedAt,
      }
    })

    const sortedItems = [...items].sort((a, b) => {
      const aUpdated = a.updated_at ? Date.parse(a.updated_at) : Number.NEGATIVE_INFINITY
      const bUpdated = b.updated_at ? Date.parse(b.updated_at) : Number.NEGATIVE_INFINITY

      if (Number.isFinite(aUpdated) && Number.isFinite(bUpdated) && aUpdated !== bUpdated) {
        return bUpdated - aUpdated
      }

      if (Number.isFinite(aUpdated) !== Number.isFinite(bUpdated)) {
        return Number.isFinite(bUpdated) ? 1 : -1
      }

      if (a.id === b.id) return 0
      return a.id < b.id ? 1 : -1
    })

    const seenIds = new Set<string>()
    const uniqueItems = sortedItems.filter((item) => {
      if (seenIds.has(item.id)) return false
      seenIds.add(item.id)
      return true
    })

    // Re-apply API-level limit guard after normalization/deduping in case upstream query
    // unexpectedly returns more rows than requested.
    const boundedItems = uniqueItems.slice(0, limit)

    const totalCount = Math.max(normalizedCount, uniqueItems.length)

    return NextResponse.json({
      count: totalCount,
      items: boundedItems,
      list: boundedItems,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown needs_review error'
    console.error('[unified/needs-review] unhandled error', error)

    return NextResponse.json(
      {
        error: 'Failed to fetch needs_review items',
        detail: process.env.NODE_ENV !== 'production' ? message : undefined,
      },
      { status: 500 }
    )
  }
}
