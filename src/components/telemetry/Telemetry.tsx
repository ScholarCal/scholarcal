'use client'

import { usePathname } from 'next/navigation'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'

/** Keep bearer credentials in /i/* paths out of application analytics. */
export function Telemetry() {
  const pathname = usePathname()
  if (pathname.startsWith('/shared-event/') || pathname === '/i' || pathname.startsWith('/i/')) return null
  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  )
}
