import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { canUseGmailInbox, inboxBetaResponseBody } from '@/lib/integrations/inboxAccess'

export const dynamic = 'force-dynamic'

/**
 * GET /api/inbox — paginated inbox with filters
 * Query params: page, limit, is_read, category, min_priority
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canUseGmailInbox(user)) return NextResponse.json(inboxBetaResponseBody(), { status: 403 })

  const { searchParams } = new URL(request.url)
  const page = Math.max(1, parseInt(searchParams.get('page') ?? '1'))
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '25')))
  const offset = (page - 1) * limit

  let query = supabase
    .from('inbox_messages')
    .select('*', { count: 'exact' })
    .eq('user_id', user.id)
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
