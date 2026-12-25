import { MAX_AGENT_EVENT_LIST, MAX_LIST_RANGE_MS } from '@/lib/events/agentEvents'
import { publicConnectedEvents } from '@/lib/publicApi/connectedEvents'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { z } from 'zod'

const getParamsSchema = z.object({
  start: z.string().datetime(),
  end: z.string().datetime(),
})

export const dynamic = 'force-dynamic'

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

  const { searchParams } = new URL(request.url)
  const parsed = getParamsSchema.safeParse({
    start: searchParams.get('start'),
    end: searchParams.get('end'),
  })

  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid parameters', details: parsed.error.flatten() }, { status: 400 })
  }

  const includeConnected = searchParams.get('include_connected') === 'true'
  const span = Date.parse(parsed.data.end) - Date.parse(parsed.data.start)
  if (includeConnected && (span <= 0 || span > MAX_LIST_RANGE_MS)) {
    return NextResponse.json({ error: 'Connected availability range must be positive and no longer than 92 days' }, { status: 400 })
  }

  // API-key traffic bypasses RLS, so every query must filter by the
  // authenticated user's id explicitly.
  const query = supabase
    .from('user_events')
    .select('id, start_time, end_time, title, status', includeConnected ? { count: 'exact' } : {})
    .eq('user_id', auth.userId)
    .neq('status', 'agent_job')
    .gte('start_time', parsed.data.start)
    .lte('end_time', parsed.data.end)

  const { data, error, count } = await (includeConnected
    ? query.order('start_time').limit(MAX_AGENT_EVENT_LIST)
    : query)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  if (includeConnected) {
    const connected = await publicConnectedEvents(supabase, auth.userId, parsed.data)
    const merged = [...(data ?? []), ...connected.events].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))
    return NextResponse.json({
      success: true, data: merged.slice(0, MAX_AGENT_EVENT_LIST), connected_partial: connected.partial,
      truncated: (count ?? 0) > (data?.length ?? 0) || merged.length > MAX_AGENT_EVENT_LIST,
    })
  }
  return NextResponse.json({ success: true, data })
}
