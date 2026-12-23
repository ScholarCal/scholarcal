import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { parseMeetingsQuery } from '@/app/api/meetings/pagination'
import { z } from 'zod'

const meetingSchema = z.object({
  title: z.string().min(1).max(255),
  source: z.string().optional().default('api'),
  participants: z.array(z.any()).optional().default([]),
})

export const dynamic = 'force-dynamic'

// Agent-facing list of the owner's meetings, newest first. Read-only mirror of
// GET /api/meetings, authenticated by API key + agent:read. Supports ?status=,
// ?page=, ?limit= via the shared pagination parser.
export async function GET(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const query = parseMeetingsQuery(new URL(request.url).searchParams)
  const db = supabase as any

  let builder = db
    .from('meeting_sessions')
    .select(
      'id,title,status,started_at,stopped_at,summary_status,recommendations_status,transcript_status,organization_id',
      { count: 'exact' },
    )
    .eq('user_id', auth.userId)
    .order('started_at', { ascending: false })
  if (query.statuses) {
    builder = builder.in('status', query.statuses)
  }
  // ORG-008: the owner's meetings tagged with one organization.
  if (query.organizationId === null) {
    return NextResponse.json({ error: 'organization_id must be an id' }, { status: 400 })
  }
  if (query.organizationId) builder = builder.eq('organization_id', query.organizationId)

  const { data, error, count } = await builder.range(query.offset, query.to)
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    data: data ?? [],
    count: count ?? null,
    page: query.page,
    limit: query.limit,
  })
}

export async function POST(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = meetingSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }
  const db = supabase as any

  const { data, error } = await db
    .from('meeting_sessions')
    .insert({
      user_id: auth.userId,
      title: parsed.data.title,
      source: parsed.data.source,
      status: 'scheduled',
      participants: parsed.data.participants,
    })
    .select('id, title, status, started_at')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // Construct a join URL for the meeting room (WebRTC placeholder)
  const joinUrl = `https://scholarcal.com/meeting/${data.id}`

  return NextResponse.json({ 
    success: true, 
    data: {
      ...data,
      join_url: joinUrl
    }
  }, { status: 201 })
}
