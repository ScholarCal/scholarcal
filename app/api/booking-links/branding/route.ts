import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { BOOKING_PAGE_BRANDING_PLAN_LABEL, canCustomizeBookingPage } from '@/lib/billing/bookingPageBranding'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { BRANDING_MAX_BODY_CHARS, BrandingImageError, brandingUpdateSchema, processBrandingImage } from '@/lib/bookingLinks/branding'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const COLUMNS = 'has_logo,has_background,background_color,updated_at'
const UPGRADE = { error: `A custom logo and background are part of the ${BOOKING_PAGE_BRANDING_PLAN_LABEL} plan.`, code: 'UPGRADE_REQUIRED', upgradeUrl: '/pricing' }

function view(row: any) {
  return { hasLogo: row?.has_logo === true, hasBackground: row?.has_background === true, backgroundColor: row?.background_color ?? null, updatedAt: row?.updated_at ?? null }
}

async function allowed(userId: string): Promise<boolean | null> {
  try { return canCustomizeBookingPage(await resolveFreshBillingTier(userId)) } catch { return null }
}

/** GET: the owner's booking-page branding plus whether their tier allows it (BKL-006). */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const [canCustomize, { data, error }] = await Promise.all([
    allowed(auth.user.id),
    (auth.supabase as any).from('booking_page_branding').select(COLUMNS).eq('user_id', auth.user.id).maybeSingle(),
  ])
  if (error) return NextResponse.json({ error: 'Booking page branding could not be loaded.' }, { status: 503, headers: NO_STORE })
  return NextResponse.json({ canCustomize: canCustomize === true, planLabel: BOOKING_PAGE_BRANDING_PLAN_LABEL, branding: view(data) }, { headers: NO_STORE })
}

/** PUT: set any of logo / background_image / background_color; null clears a field. */
export async function PUT(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const canCustomize = await allowed(auth.user.id)
  if (canCustomize === null) return NextResponse.json({ error: 'Your plan could not be checked. Please try again.' }, { status: 503, headers: NO_STORE })
  if (!canCustomize) return NextResponse.json(UPGRADE, { status: 403, headers: NO_STORE })
  if (Number(request.headers.get('content-length')) > BRANDING_MAX_BODY_CHARS) return NextResponse.json({ error: 'Image is too large.' }, { status: 413, headers: NO_STORE })
  const raw = await request.text()
  if (raw.length > BRANDING_MAX_BODY_CHARS) return NextResponse.json({ error: 'Image is too large.' }, { status: 413, headers: NO_STORE })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Invalid branding settings.' }, { status: 400, headers: NO_STORE }) }
  const parsed = brandingUpdateSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Choose a PNG, JPEG or WebP image, or a colour like #1f2937.' }, { status: 400, headers: NO_STORE })
  const update: Record<string, string | null> = {}
  try {
    if (parsed.data.logo !== undefined) update.logo_data = parsed.data.logo === null ? null : await processBrandingImage(parsed.data.logo, 'logo')
    if (parsed.data.background_image !== undefined) update.background_data = parsed.data.background_image === null ? null : await processBrandingImage(parsed.data.background_image, 'background')
  } catch (error) {
    if (error instanceof BrandingImageError) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE })
    return NextResponse.json({ error: 'This image could not be processed. Choose another image.' }, { status: 400, headers: NO_STORE })
  }
  if (parsed.data.background_color !== undefined) update.background_color = parsed.data.background_color === null ? null : parsed.data.background_color.toLowerCase()
  if (Object.keys(update).length === 0) return NextResponse.json({ error: 'Nothing to update.' }, { status: 400, headers: NO_STORE })
  const { data, error } = await (auth.supabase as any).from('booking_page_branding')
    .upsert({ user_id: auth.user.id, ...update, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select(COLUMNS).single()
  if (error) return NextResponse.json({ error: 'Could not save booking page branding. Please try again.' }, { status: 503, headers: NO_STORE })
  return NextResponse.json({ canCustomize: true, branding: view(data) }, { headers: NO_STORE })
}
