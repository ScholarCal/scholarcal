/**
 * Where the intro's Connect buttons go, and what counts as connected.
 *
 * OAuth must come back inside the app shell (ONB-007): `/` is the marketing
 * page, where the intro is not mounted. Google honours `return_to` (sanitized
 * to a same-origin path by `sanitizeReturnTo`); the Microsoft callback always
 * returns to /dashboard.
 */
export const INTRO_RETURN_PATH = '/dashboard'

export const SCHEDULE_OAUTH_PROVIDERS = [
  // Ask for Gmail sending up front: meeting follow-ups need it, and a
  // calendar-only grant used to fail later with no way to fix it.
  {
    id: 'google',
    label: 'Google Calendar + Gmail',
    href: `/api/integrations/google/connect?scope=mail&return_to=${encodeURIComponent(INTRO_RETURN_PATH)}`,
  },
  { id: 'microsoft', label: 'Outlook / Microsoft 365', href: '/api/integrations/microsoft/connect' },
] as const

export function scheduleSourcesConnected(
  connections: ReadonlyArray<{ provider: string; status: string }>,
  canvasFeed: boolean,
): { google: boolean; microsoft: boolean; canvas: boolean } {
  const active = (provider: string) => connections.some((c) => c.provider === provider && c.status === 'active')
  return { google: active('google'), microsoft: active('microsoft'), canvas: canvasFeed || active('canvas') }
}
