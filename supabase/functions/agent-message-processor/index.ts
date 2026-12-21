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

  // Find agents with pending messages
  const { data: pendingMessages } = await supabase
    .from('agent_messages')
    .select('to_agent_id')
    .eq('status', 'pending')
    .limit(100)

  const uniqueAgentIds = [...new Set((pendingMessages ?? []).map((m: { to_agent_id: string }) => m.to_agent_id))]

  // Get user_ids for these agents
  let processed = 0
  let failed = 0

  for (const agentId of uniqueAgentIds) {
    const { data: agent } = await supabase
      .from('agent_profiles')
      .select('user_id')
      .eq('id', agentId)
      .single()

    if (!agent) { failed++; continue }

    try {
      const res = await fetch(`${appUrl}/api/agent/process`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({ userId: agent.user_id }),
      })
      if (res.ok) processed++
      else failed++
    } catch {
      failed++
    }
  }

  // Expire old messages
  await supabase
    .from('agent_messages')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())

  return new Response(JSON.stringify({ processed, failed, durationMs: Date.now() - startMs }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
