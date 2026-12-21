/**
 * The referral code rides in a cookie between clicking a friend's link and
 * finishing OAuth. Sign-in leaves the site, so a query parameter would not
 * survive the round trip.
 */
export const REFERRAL_COOKIE = 'sc_ref'
export const REFERRAL_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export function referralCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge: REFERRAL_COOKIE_MAX_AGE_SECONDS,
  }
}

/** The public share URL for a code. */
export function referralUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, '')}/r/${encodeURIComponent(code)}`
}
