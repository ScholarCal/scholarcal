import { NextResponse } from 'next/server'
import { buildAppleAppSiteAssociation } from '@/lib/native/siteAssociations'

export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json(buildAppleAppSiteAssociation(), {
    headers: {
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
    },
  })
}
