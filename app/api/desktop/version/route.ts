import { NextResponse } from 'next/server'
import { downloadUrls, resolveShellRelease, shellStatus } from '@/lib/desktop/shellVersion'

export const dynamic = 'force-dynamic'

/**
 * DSK-001: the desktop shell's version contract, public and unauthenticated.
 *
 * GET /api/desktop/version[?current=1.0.1]
 *   { latest, minimum, notes, download_urls, release_page, ui: 'synced',
 *     current?, status?: 'current' | 'update_available' | 'update_required' | 'unknown' }
 *
 * `ui: 'synced'` states that UI and web changes need no binary update: the
 * desktop and companion windows load scholarcal.com.
 */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') || url.origin
  const release = resolveShellRelease()
  const current = url.searchParams.get('current')?.slice(0, 64) || null
  return NextResponse.json({
    latest: release.latest,
    minimum: release.minimum,
    notes: release.notes,
    ui: 'synced',
    download_urls: downloadUrls(origin, release.latest),
    release_page: `${origin}/download`,
    ...(current ? { current, status: shellStatus(current, release) } : {}),
  }, { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300' } })
}
