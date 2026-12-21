import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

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

  // Find all active users (those with events today or recent activity)
  const today = new Date().toISOString().slice(0, 10)
  const { data: users } = await supabase
    .from('user_events')
    .select('user_id')
    .gte('start_time', `${today}T00:00:00`)
    .lte('start_time', `${today}T23:59:59`)
    .limit(500)

  const uniqueUserIds = [...new Set((users ?? []).map((u: { user_id: string }) => u.user_id))]

  let sent = 0
  let failed = 0

  for (const userId of uniqueUserIds) {
    try {
      // Generate suggestions
      const res = await fetch(`${appUrl}/api/briefing`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
      })
      if (res.ok) sent++
      else failed++
    } catch {
      failed++
    }
  }

  return new Response(JSON.stringify({ sent, failed, durationMs: Date.now() - startMs }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
