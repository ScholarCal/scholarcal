import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { detectFeedProvider, fetchIcsUrl, normalizeFeedUrl, parseIcsText, syncSubscription } from '@/lib/integrations/icalSubscriptions'

const createSchema = z.object({
  url: z.string().url(),
  name: z.string().optional(),
})

export const dynamic = 'force-dynamic'

// Bearer as well as cookies: the iOS app carries a token, not a session
// cookie, and calendar feeds are a setting it has to be able to manage.
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const { data, error } = await (supabase as any)
    .from('calendar_subscriptions')
    .select('id, name, feed_url, enabled, last_synced_at, last_error, consecutive_failures, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ subscriptions: data ?? [] })
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })

  // Apple Calendar shares webcal:// links; store and fetch them as https (ICS-001).
  const url = normalizeFeedUrl(parsed.data.url)
  try {
    const ics = await fetchIcsUrl(url)
    const parsedEvents = parseIcsText(ics)
    if (parsedEvents.length === 0) {
      console.warn('[subscriptions] Feed parsed but 0 events', { url: url.slice(0, 80) })
      // Allow empty feeds — Canvas feeds may have no current events
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'ICAL_VALIDATION_FAILED'
    console.error('[subscriptions] Feed validation failed', { url: url.slice(0, 80), error: msg })
    return NextResponse.json({ error: msg }, { status: 400 })
  }

  const insertPayload = {
    user_id: user.id,
    name: parsed.data.name ?? null,
    feed_url: url,
    provider_hint: detectFeedProvider(url),
    enabled: true,
  }

  const { data: sub, error } = await (supabase as any)
    .from('calendar_subscriptions')
    .upsert(insertPayload, { onConflict: 'user_id,feed_url' })
    .select('id, feed_url')
    .single()

  if (error || !sub) return NextResponse.json({ error: error?.message ?? 'Failed to save subscription' }, { status: 500 })

  const syncResult = await syncSubscription(supabase, user.id, sub)
  return NextResponse.json({ success: true, subscriptionId: sub.id, sync: syncResult })
}
