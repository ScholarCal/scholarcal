import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

Deno.serve(async () => {
  const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL')
  if (!appUrl) {
    return new Response(JSON.stringify({ error: 'Missing required env: NEXT_PUBLIC_APP_URL' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  try {
    const response = await fetch(`${appUrl}/api/a2a/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceRoleKey}` },
      body: JSON.stringify({ limit: 25 }),
    })
    return new Response(await response.text(), { status: response.status, headers: { 'Content-Type': 'application/json' } })
  } catch (error) {
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : 'A2A poll dispatch failed' }), {
      status: 502, headers: { 'Content-Type': 'application/json' },
    })
  }
})
