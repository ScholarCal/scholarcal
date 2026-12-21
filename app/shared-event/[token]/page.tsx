import { notFound } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { EventShares } from '@/lib/calendar/eventShare'
import { SharedEventCard } from './SharedEventCard'

export const dynamic = 'force-dynamic'

export default async function Page({ params }: { params: { token: string } }) {
  const shares = new EventShares(createAdminClient())
  const shared = await shares.resolve(params.token)
  if (!shared) notFound()
  const auth = await createClient()
  const { data: { user } } = await auth.auth.getUser()
  const canAdd = !!user && await shares.connected(shared.owner, user.id)
  return <SharedEventCard token={params.token} event={shared.event} canAdd={canAdd} />
}
