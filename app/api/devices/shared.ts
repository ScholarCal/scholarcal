import { NextResponse } from 'next/server'
import type { DeviceError } from '@/lib/devices/registry'

export const noStore = { 'Cache-Control': 'private, no-store' }

export function deviceError(result: DeviceError) {
  return NextResponse.json({ error: result.message, code: result.error }, { status: result.status, headers: noStore })
}

/**
 * Only the Electron main processes can send this request: `Sec-` headers are
 * forbidden to page scripts, so a script in a ScholarCal page cannot mint a
 * code even with the user's cookies (same rule as /api/companion/session).
 */
export function fromDesktopShell(request: Request) {
  return request.headers.get('origin') === new URL(request.url).origin &&
    request.headers.get('sec-scholarcal-companion') === '1'
}
