import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type FanOutStats = { fulfilled: number; rejected: number }

async function batchedFanOut<T>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<boolean>
): Promise<FanOutStats> {
  let fulfilled = 0
  let rejected = 0

  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize)
    const settled = await Promise.allSettled(chunk.map((item) => fn(item)))
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value) fulfilled++
      else rejected++
    }
  }
  return { fulfilled, rejected }
}

Deno.serve(async () => {
  const startMs = Date.now()

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL')

  if (!appUrl) {
    return new Response(JSON.stringify({ error: 'Missing required env: NEXT_PUBLIC_APP_URL' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey)

  const providers: Record<string, FanOutStats> = {}

  for (const provider of ['google', 'microsoft'] as const) {
    // Find users with active connections that have inbox scopes
    const threshold = new Date(Date.now() - 15 * 60 * 1000).toISOString()
    const { data: connections } = await supabase
      .from('calendar_integrations')
      .select('user_id')
      .eq('provider', provider)
      .eq('status', 'active')
      .or(`last_inbox_sync_at.is.null,last_inbox_sync_at.lt.${threshold}`)

    const userIds = (connections ?? []).map((c: { user_id: string }) => c.user_id)

    if (userIds.length === 0) {
      providers[provider] = { fulfilled: 0, rejected: 0 }
      continue
    }

    providers[provider] = await batchedFanOut(userIds, 5, async (userId) => {
      const res = await fetch(`${appUrl}/api/inbox/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ provider, userId }),
      })
      return res.ok
    })
  }

  return new Response(JSON.stringify({ providers, durationMs: Date.now() - startMs }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
