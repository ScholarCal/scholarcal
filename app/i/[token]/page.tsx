import type { Metadata } from 'next'
import { createAdminClient } from '@/lib/supabase/admin'
import { INVITATION_LINK_UNAVAILABLE } from '@/lib/invitations/invitationResponseTokens'
import InvitationResponseCard, { type PublicInvitation } from './InvitationResponseCard'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Event invitation | ScholarCal',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
}

function UnavailableInvitation() {
  return (
    <div className="w-full max-w-lg rounded-2xl border bg-card/90 p-8 text-center shadow-2xl">
      <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
      <p className="mt-3 text-muted-foreground">{INVITATION_LINK_UNAVAILABLE.error}</p>
    </div>
  )
}

export default async function InvitationResponsePage({ params }: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  let invitation: PublicInvitation | null = null

  try {
    const db = createAdminClient()
    const { data } = await (db as any).rpc(
      'get_calendar_event_invitation_by_response_token',
      { p_token: token },
    )
    const row = Array.isArray(data) ? data[0] : data
    invitation = row
      ? { ...row, status: row.invitation_status }
      : null
  } catch {
    invitation = null
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-background via-muted/40 to-background p-4">
      {invitation
        ? <InvitationResponseCard token={token} invitation={invitation} />
        : <UnavailableInvitation />}
    </main>
  )
}
