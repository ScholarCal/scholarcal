import { notFound, redirect } from 'next/navigation'
import { enabled, limit } from '@/lib/mcpOAuth/config'
import { client, db, secret, unique } from '@/lib/mcpOAuth/server'
import { authorization } from '@/lib/mcpOAuth/client'
import { hashApiKey } from '@/lib/auth/apiKey'
import { createClient } from '@/lib/supabase/server'
import { Consent } from './Consent'

export const dynamic = 'force-dynamic'
export const metadata = { referrer: 'no-referrer', robots: { index: false } }
export default async function Authorize({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (!enabled()) notFound()
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) {
    if (typeof v !== 'string') return <p>Invalid request</p>
    q.set(k, v)
  }
  const {
    data: { user },
  } = await (await createClient()).auth.getUser()
  if (!user) redirect('/auth/signin?returnTo=' + encodeURIComponent('/oauth/authorize?' + q))
  try {
    const id = q.get('client_id') || ''
    const payload = authorization(unique(q), await client(id))
    const { data, error } = await db()
      .from('oauth_grants')
      .select('client_id')
      .eq('user_id', user.id)
      .is('revoked_at', null)
    if (error) throw Error()
    if (data.length >= limit && !data.some((g) => g.client_id === id))
      return <p>Disconnect your oldest unused app in Settings → API Keys before connecting another.</p>
    const csrf = secret()
    const saved = await db()
      .from('oauth_consent')
      .insert({ digest: hashApiKey(csrf), owner_id: user.id, payload })
    if (saved.error) throw Error()
    return (
      <Consent
        email={user.email || ''}
        name={payload.name}
        host={payload.host}
        scopes={payload.scopes}
        local={payload.local}
        csrf={csrf}
      />
    )
  } catch (e) {
    const reason =
      e instanceof Error && ['invalid_target', 'invalid_scope', 'invalid_redirect_uri'].includes(e.message)
        ? e.message
        : 'invalid_request'
    return (
      <main className="mx-auto max-w-md p-8">
        <h1>Can’t connect this app</h1>
        <p>{reason}</p>
      </main>
    )
  }
}
