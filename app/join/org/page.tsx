import { createAdminClient } from '@/lib/supabase/admin'
import { Invitations } from '@/lib/organizations/invitations'
import JoinOrganization from './JoinOrganization'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  const valid = typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
    && await new Invitations(createAdminClient()).available(token)
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <section className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-8 shadow-sm">
        <h1 className="text-xl font-semibold">Organization invitation</h1>
        {valid && token ? <JoinOrganization token={token} /> : (
          <p>This invitation is invalid, expired, revoked or already used. Ask an organization admin for a new link.</p>
        )}
      </section>
    </main>
  )
}
