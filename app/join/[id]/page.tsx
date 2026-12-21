import type { Metadata } from 'next'
import JoinCalendarCard from './JoinCalendarCard'
import {
  getPublicSharedCalendarInvitation,
  sharedCalendarInvitationCard,
} from '@/lib/sharedCalendars/publicInvitation'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const preview = await getPublicSharedCalendarInvitation(id).catch(() => null)
  const card = sharedCalendarInvitationCard(preview)
  const url = `https://scholarcal.com/join/${encodeURIComponent(id)}`
  const image = '/images/brand/scholarcal-social-card.png?v=20260908a'
  return {
    title: `${card.title} | ScholarCal`,
    description: card.description,
    robots: { index: false, follow: false, nocache: true },
    referrer: 'no-referrer',
    openGraph: {
      title: card.title,
      description: card.description,
      url,
      siteName: 'ScholarCal',
      type: 'website',
      images: [{ url: image, width: 1200, height: 630, alt: card.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: card.title,
      description: card.description,
      images: [image],
    },
  }
}

export default async function JoinCalendarPage({ params }: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const preview = await getPublicSharedCalendarInvitation(id).catch(() => null)
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-background via-muted/50 to-background p-4">
      {preview ? (
        <JoinCalendarCard invitationToken={id} initialInfo={preview} />
      ) : (
        <div className="w-full max-w-md rounded-2xl border bg-card/90 p-8 text-center shadow-2xl">
          <h1 className="text-2xl font-semibold">Invitation unavailable</h1>
          <p className="mt-3 text-muted-foreground">This shared calendar invitation is invalid, expired, or was declined.</p>
        </div>
      )}
    </main>
  )
}
