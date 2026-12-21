import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { checkCanvasFeedLink, isCanvasFeed } from '@/lib/integrations/canvasFeedLinks'
import { fetchIcsUrl, parseIcsText, syncSubscription } from '@/lib/integrations/icalSubscriptions'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth
  const subscriptions = () => (supabase as any).from('calendar_subscriptions')
  const { data: sub, error } = await subscriptions()
    .select('id, name, feed_url')
    .eq('id', params.id)
    .eq('user_id', user.id)
    .single()
  if (error || !sub) return NextResponse.json({ error: 'Subscription not found' }, { status: 404 })

  const body = await request.json().catch(() => ({}))
  let url = sub.feed_url
  if (body?.url !== undefined) {
    const link = checkCanvasFeedLink(typeof body.url === 'string' ? body.url : '')
    const invalid = () =>
      NextResponse.json({ error: 'Check the Calendar Feed link in Canvas.' }, { status: 400 })
    if (!isCanvasFeed(sub) || !link.ok) return invalid()
    try {
      parseIcsText(await fetchIcsUrl(link.url))
    } catch {
      return invalid()
    }
    url = link.url
    const saved = await subscriptions()
      .update({
        feed_url: url,
        etag: null,
        last_modified: null,
        content_hash: null,
        next_sync_at: new Date().toISOString(),
      })
      .eq('id', params.id)
      .eq('user_id', user.id)
      .eq('feed_url', sub.feed_url)
      .select('id')
      .single()
    if (saved.error || !saved.data)
      return NextResponse.json({ error: 'Could not update this link.' }, { status: 409 })
  }

  try {
    const out = await syncSubscription(supabase, user.id, {
      id: sub.id,
      feed_url: url,
    })
    return NextResponse.json({ success: true, sync: out })
  } catch {
    const message = 'Calendar refresh failed. Check your feed link.'
    await subscriptions()
      .update({ last_error: message })
      .eq('id', sub.id)
      .eq('user_id', user.id)
      .eq('feed_url', url)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
