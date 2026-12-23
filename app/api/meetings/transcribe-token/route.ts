import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { hasRealtimeCaptions } from '@/lib/meetings/live/captionAccess'
import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js'

export const dynamic = 'force-dynamic'

/**
 * Mints a single-use token for live meeting transcription.
 *
 * The device streams microphone audio straight to ElevenLabs over a WebSocket,
 * which means it needs credentials — and a mobile binary is not a place to keep
 * an API key. Anyone can read one out of a shipped app. So the key stays here
 * and the device gets a token that is single-use and expires in 15 minutes,
 * which is worth nothing to anyone who extracts it afterwards.
 *
 * Authenticated deliberately: an open token endpoint is an open invitation to
 * spend someone else's transcription budget.
 *
 * Paid plans only (MTG-012): free accounts get 403 UPGRADE_REQUIRED and keep
 * the chunked transcription path. The tier is resolved fresh on the server and
 * a lookup failure fails closed.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const aiDenied = await aiPermissionGate(auth.user.id)
  if (aiDenied) return aiDenied

  let tier
  try {
    tier = await resolveFreshBillingTier(auth.user.id)
  } catch (error) {
    console.error('[meetings.transcribe-token] billing lookup failed', error)
    return NextResponse.json({
      error: 'Could not start live transcription.',
      code: 'BILLING_LOOKUP_FAILED',
    }, { status: 503 })
  }
  if (!hasRealtimeCaptions(tier)) {
    return NextResponse.json({
      error: 'Live captions are included with ScholarCal’s paid plans.',
      code: 'UPGRADE_REQUIRED',
    }, { status: 403 })
  }

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim()
  if (!apiKey) {
    // Live transcription is an enhancement over the segment uploads, which keep
    // working regardless — so this is "not available", not "recording failed".
    return NextResponse.json({
      error: 'Live transcription is not configured.',
      code: 'LIVE_TRANSCRIPTION_NOT_CONFIGURED',
    }, { status: 503 })
  }

  try {
    const client = new ElevenLabsClient({ apiKey })
    const { token } = await client.tokens.singleUse.create('realtime_scribe')
    return NextResponse.json({ token }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[meetings.transcribe-token] could not mint a token', error)
    return NextResponse.json({
      error: 'Could not start live transcription.',
      code: 'LIVE_TRANSCRIPTION_TOKEN_FAILED',
    }, { status: 502 })
  }
}
