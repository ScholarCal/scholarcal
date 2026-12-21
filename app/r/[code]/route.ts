/**
 * GET /r/<code> — a "Join me on ScholarCal" link.
 *
 * Remembers the code in a cookie and renders a tiny branded handoff page. The
 * JavaScript redirect sends human visitors to sign in, while link-preview bots
 * can read the referral-specific Open Graph card instead of the site's generic
 * marketing metadata. Crediting happens in /auth/callback once an account exists.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { normalizeReferralCode } from '@/lib/referrals/ReferralService'
import { REFERRAL_COOKIE, referralCookieOptions } from '@/lib/referrals/referralCookie'
import { getPublicReferrerName } from '@/lib/referrals/publicReferral'

export const dynamic = 'force-dynamic'

function htmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params
  const url = new URL(request.url)
  const code = normalizeReferralCode(raw)
  const referrerName = code ? await getPublicReferrerName(code).catch(() => null) : null
  const title = 'Join me on ScholarCal'
  const description = referrerName
    ? `${referrerName} invited you to join ScholarCal, the shared calendar for people and their scheduling agents.`
    : 'You were invited to join ScholarCal, the shared calendar for people and their scheduling agents.'
  const signInUrl = new URL('/auth/signin', url.origin).toString()
  const imageUrl = new URL('/images/brand/scholarcal-social-card.png?v=20260908a', url.origin).toString()
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${htmlEscape(title)}</title><meta name="description" content="${htmlEscape(description)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="ScholarCal">
<meta property="og:title" content="${htmlEscape(title)}"><meta property="og:description" content="${htmlEscape(description)}">
<meta property="og:url" content="${htmlEscape(url.toString())}"><meta property="og:image" content="${htmlEscape(imageUrl)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${htmlEscape(title)}">
<meta name="twitter:description" content="${htmlEscape(description)}"><meta name="twitter:image" content="${htmlEscape(imageUrl)}">
<script>location.replace(${JSON.stringify(signInUrl)})</script></head>
<body><main><h1>${htmlEscape(title)}</h1><p>${htmlEscape(description)}</p><a href="${htmlEscape(signInUrl)}">Continue to ScholarCal</a></main></body></html>`
  const response = new NextResponse(body, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('X-Robots-Tag', 'noindex, nofollow')

  if (code) {
    const secure = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https'
    response.cookies.set(REFERRAL_COOKIE, code, referralCookieOptions(secure))
  }
  return response
}
