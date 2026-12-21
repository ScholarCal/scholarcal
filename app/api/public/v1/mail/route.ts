import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { canUserIdUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

// Agent-facing inbox list, newest first. Read-only mirror of GET /api/inbox,
// authenticated by API key + agent:read. Filters: is_read, category,
// min_priority, page, limit.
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
  if (!(await canUserIdUseGmailInbox(supabase, auth.userId))) {
    return NextResponse.json(inboxBetaResponseBody(), { status: 403 })
  }

  const { searchParams } = new URL(request.url)
  const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'))
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '25')))
  const offset = (page - 1) * limit

  let query = (supabase as any)
    .from('inbox_messages')
    .select('*', { count: 'exact' })
    .eq('user_id', auth.userId)
    .order('received_at', { ascending: false })
    .range(offset, offset + limit - 1)

  const isRead = searchParams.get('is_read')
  if (isRead === 'true') query = query.eq('is_read', true)
  if (isRead === 'false') query = query.eq('is_read', false)

  const category = searchParams.get('category')
  if (category) query = query.eq('category', category)

  const minPriority = searchParams.get('min_priority')
  if (minPriority) query = query.gte('priority_score', parseFloat(minPriority))

  const { data, count, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    messages: data ?? [],
    total: count ?? 0,
    page,
    limit,
  })
}
