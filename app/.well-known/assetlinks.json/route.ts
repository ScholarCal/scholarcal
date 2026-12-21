import { NextResponse } from 'next/server'
import {
  buildAndroidAssetLinks,
  parseAndroidReleaseFingerprints,
} from '@/lib/native/siteAssociations'

export const dynamic = 'force-dynamic'

export function GET() {
  const fingerprints = parseAndroidReleaseFingerprints(
    process.env.ANDROID_APP_SHA256_FINGERPRINTS,
  )

  return NextResponse.json(buildAndroidAssetLinks(fingerprints), {
    status: fingerprints.length > 0 ? 200 : 503,
    headers: {
      'Cache-Control': fingerprints.length > 0
        ? 'public, max-age=3600, stale-while-revalidate=86400'
        : 'no-store',
    },
  })
}
