import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { decodeStoredImage } from '@/lib/bookingLinks/branding'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NOT_FOUND = () => new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })

/**
 * The signed-in owner's own booking-page logo or background, for the
 * thumbnails in Settings → Booking page (BKL-007). Always filtered by the
 * caller's user id (API-key auth gets the service-role client).
 */
export async function GET(request: Request, { params }: { params: Promise<{ asset: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { asset } = await params
  if (asset !== 'logo' && asset !== 'background') return NOT_FOUND()
  const column = asset === 'logo' ? 'logo_data' : 'background_data'
  const { data, error } = await (auth.supabase as any).from('booking_page_branding').select(column).eq('user_id', auth.user.id).maybeSingle()
  if (error) return NOT_FOUND()
  const bytes = decodeStoredImage(data?.[column])
  if (!bytes) return NOT_FOUND()
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  })
}
