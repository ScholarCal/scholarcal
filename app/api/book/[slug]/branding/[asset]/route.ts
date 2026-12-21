import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isValidBookingSlug, loadActiveBookingLink } from '@/lib/bookingLinks/publicLink'
import { consumeBookingBudget } from '@/lib/bookingLinks/rateLimit'
import { decodeStoredImage, ownerCanCustomizeBookingPage } from '@/lib/bookingLinks/branding'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = () => new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })

/** Serves an owner's booking-page logo or background to guests (BKL-006). */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string; asset: string }> }) {
  const { slug, asset } = await params
  if (!isValidBookingSlug(slug) || (asset !== 'logo' && asset !== 'background')) return NOT_FOUND()
  const db = createAdminClient()
  if (await consumeBookingBudget(db, request, slug, 'view') === 'limited') {
    return new NextResponse(null, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } })
  }
  const link = await loadActiveBookingLink(db, slug)
  if (!link) return NOT_FOUND()
  if (!(await ownerCanCustomizeBookingPage(link.owner_user_id))) return NOT_FOUND()
  const column = asset === 'logo' ? 'logo_data' : 'background_data'
  const { data } = await (db as any).from('booking_page_branding').select(column).eq('user_id', link.owner_user_id).maybeSingle()
  const bytes = decodeStoredImage(data?.[column])
  if (!bytes) return NOT_FOUND()
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  })
}
