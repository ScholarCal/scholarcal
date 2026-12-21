import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

Deno.serve(async () => {
  const appUrl = Deno.env.get('NEXT_PUBLIC_APP_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!appUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Missing required env: NEXT_PUBLIC_APP_URL, SUPABASE_SERVICE_ROLE_KEY' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const target = `${appUrl.replace(/\/$/, '')}/api/assistant/workflow/process`

  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({ limit: 10 }),
    })

    const text = await res.text()
    return new Response(text, {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (e) {
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : 'Unknown error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }
})
