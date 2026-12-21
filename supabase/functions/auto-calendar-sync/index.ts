import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

type FanOutStats = {
  fulfilled: number
  rejected: number
}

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
      if (result.status === 'fulfilled' && result.value) {
        fulfilled += 1
      } else {
        rejected += 1
      }
    }
  }

  return { fulfilled, rejected }
}

type ProviderConfig = {
  provider: string
  syncEndpoint: string
}

async function queryDueUserIds(
  supabase: ReturnType<typeof createClient>,
  provider: string,
  thresholdIso: string
): Promise<string[]> {
  const { data: connections, error } = await supabase
    .from('calendar_integrations')
    .select('user_id')
    .eq('provider', provider)
    .eq('status', 'active')
    .not('user_id', 'is', null)
    .or(`last_sync_at.is.null,last_sync_at.lt.${thresholdIso}`)

  if (error) {
    console.error(`[auto-calendar-sync] Failed to query ${provider} connections`, error)
    return []
  }

  return Array.from(
    new Set(
      (connections ?? [])
        .map((row: { user_id: string | null }) => row.user_id)
        .filter((id: string | null): id is string => typeof id === 'string' && id.length > 0)
    )
  )
}

Deno.serve(async () => {
  const startedAt = Date.now()

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL')

  if (!serviceRoleKey || !supabaseUrl || !appUrl) {
    return new Response(
      JSON.stringify({ error: 'Missing required env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_APP_URL' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey)
  const base = appUrl.replace(/\/$/, '')
  const thresholdIso = new Date(Date.now() - 30 * 60 * 1000).toISOString()

  const providers: ProviderConfig[] = [
    { provider: 'canvas', syncEndpoint: `${base}/api/integrations/canvas/sync` },
    { provider: 'google', syncEndpoint: `${base}/api/integrations/google/sync` },
    { provider: 'microsoft', syncEndpoint: `${base}/api/integrations/microsoft/sync` },
  ]

  const allResults: Record<string, { userCount: number; stats: FanOutStats }> = {}

  // Run both providers concurrently
  await Promise.all(
    providers.map(async ({ provider, syncEndpoint }) => {
      const userIds = await queryDueUserIds(supabase, provider, thresholdIso)

      if (userIds.length === 0) {
        allResults[provider] = { userCount: 0, stats: { fulfilled: 0, rejected: 0 } }
        return
      }

      const stats = await batchedFanOut(userIds, 5, async (userId) => {
        try {
          const response = await fetch(syncEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${serviceRoleKey}`,
            },
            body: JSON.stringify({ userId }),
          })
          return response.ok
        } catch {
          return false
        }
      })

      allResults[provider] = { userCount: userIds.length, stats }
    })
  )

  const durationMs = Date.now() - startedAt

  return new Response(
    JSON.stringify({ providers: allResults, durationMs }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )
})
