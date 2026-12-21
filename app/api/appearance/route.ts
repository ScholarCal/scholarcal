import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { appearanceSettingsSchema, backgroundSchema, DEFAULT_BACKGROUND } from '@/lib/appearance/schema'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const requestedVersion = new URL(request.url).searchParams.get('version')
  if (requestedVersion !== null) {
    // Check metadata before selecting the potentially multi-megabyte image:
    // suppressing only the HTTP response still incurs Supabase database egress.
    const { data: metadata, error: metadataError } = await (auth.supabase as any).from('user_appearance')
      .select('updated_at').eq('user_id', auth.user.id).maybeSingle()
    if (metadataError) return NextResponse.json({ error: 'Background sync is unavailable.' }, { status: 503 })
    const version = metadata?.updated_at ?? 'default'
    if (requestedVersion === version) {
      return NextResponse.json({ unchanged: true, version }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
  }
  const { data, error } = await (auth.supabase as any).from('user_appearance')
    .select('background,show_in_apps,updated_at').eq('user_id', auth.user.id).maybeSingle()
  if (error) return NextResponse.json({ error: 'Background sync is unavailable.' }, { status: 503 })
  const version = data?.updated_at ?? 'default'
  return NextResponse.json({
    background: data?.background ?? DEFAULT_BACKGROUND,
    // Carry-over to the website, desktop, and mobile apps defaults on.
    show_in_apps: data?.show_in_apps ?? true,
    version,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function PUT(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (Number(request.headers.get('content-length')) > 2_801_000) return NextResponse.json({ error: 'Image is too large.' }, { status: 413 })
  const raw = await request.text()
  if (raw.length > 2_801_000) return NextResponse.json({ error: 'Image is too large.' }, { status: 413 })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Invalid background.' }, { status: 400 }) }
  const parsed = backgroundSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Choose a supported background or WebP image.' }, { status: 400 })
  let background = parsed.data
  if (background.type === 'custom') {
    try {
      const input = Buffer.from(background.data.split(',')[1], 'base64')
      // Decode, resize and re-encode. Metadata and any non-image payload are discarded.
      const output = await sharp(input, { limitInputPixels: 16_000_000 }).rotate()
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
      background = { type: 'custom', data: `data:image/webp;base64,${output.toString('base64')}` }
      if (background.data.length > 2_800_000) throw new Error('Image too large')
    } catch { return NextResponse.json({ error: 'This image could not be processed. Choose another image.' }, { status: 400 }) }
  }
  const { data, error } = await (auth.supabase as any).from('user_appearance')
    .upsert({ user_id: auth.user.id, background, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('background,show_in_apps,updated_at').single()
  if (error) return NextResponse.json({ error: 'Could not sync background. Please try again.' }, { status: 503 })
  return NextResponse.json({ background: data.background, show_in_apps: data.show_in_apps ?? true, version: data.updated_at }, { headers: { 'Cache-Control': 'private, no-store' } })
}

/**
 * PATCH /api/appearance  { show_in_apps: boolean }
 * Whether the website, desktop, and mobile apps use the account background.
 * Bumps the version, so other open apps pick the change up on their next poll.
 */
export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = appearanceSettingsSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Send { "show_in_apps": true } or false.' }, { status: 400 })
  const { data, error } = await (auth.supabase as any).from('user_appearance')
    .upsert({ user_id: auth.user.id, show_in_apps: parsed.data.show_in_apps, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('background,show_in_apps,updated_at').single()
  if (error) return NextResponse.json({ error: 'Could not save that setting. Please try again.' }, { status: 503 })
  return NextResponse.json({ background: data.background, show_in_apps: data.show_in_apps, version: data.updated_at }, { headers: { 'Cache-Control': 'private, no-store' } })
}
