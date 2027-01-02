import { FormWatchProvider } from '@/components/FormTrap'
import { trapConfig } from '@/lib/honeyTraps/server'
import type { Metadata } from 'next'
import { PublicBookingPage } from '@/components/booking/PublicBookingPage'

export const metadata: Metadata = { title: 'Book time — ScholarCal', robots: { index: false, follow: false } }

export default async function BookingPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <FormWatchProvider enabled={!!trapConfig()}>
      <PublicBookingPage slug={(await params).slug} />
    </FormWatchProvider>
  )
}
