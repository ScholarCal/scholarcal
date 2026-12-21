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

  // Find users with untriaged messages
  const { data: users } = await supabase
    .from('inbox_messages')
    .select('user_id')
    .is('triaged_at', null)
    .limit(100)

  const uniqueUserIds = [...new Set((users ?? []).map((u: { user_id: string }) => u.user_id))]

  let processed = 0
  let failed = 0

  for (const userId of uniqueUserIds) {
    try {
      const res = await fetch(`${appUrl}/api/inbox/triage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ userId }),
      })
      if (res.ok) processed++
      else failed++
    } catch {
      failed++
    }
  }

  return new Response(JSON.stringify({ processed, failed, durationMs: Date.now() - startMs }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
