/**
 * DSK-011: Mac desktop sign-in runs in the person's own browser.
 *
 * An Electron window cannot use the Mac's platform passkey (Touch ID), so
 * Google's "Complete sign-in using your passkey" step never finished inside the
 * app. The desktop shell now opens the provider's sign-in page in Safari/Chrome.
 * The browser comes back to /auth/callback with `handoff=desktop`, which does NOT
 * exchange the code there (the PKCE code verifier lives in the app's cookies,
 * not the browser's). It hands the code to the app through a
 * `scholarcal-desktop://auth/callback` link instead, and the app loads the normal
 * /auth/callback, where the exchange succeeds.
 *
 * The code alone is useless to anyone who intercepts it: exchanging it needs the
 * verifier, which never leaves the app.
 */

export const DESKTOP_HANDOFF_PARAM = 'handoff'
export const DESKTOP_HANDOFF_VALUE = 'desktop'
export const DESKTOP_AUTH_CALLBACK_URL = 'scholarcal-desktop://auth/callback'

/** Query parameters carried from the browser back to the app. Everything else is dropped. */
export const DESKTOP_HANDOFF_FORWARDED_PARAMS = [
  'code',
  'returnTo',
  'provider',
  'error',
  'error_code',
  'error_description',
] as const

type ExternalSignInBridge = { signInExternally?: (url: string) => Promise<boolean> | boolean }

/** The shell's "open sign-in in the browser" bridge, or null outside the Mac desktop app. */
export function desktopExternalSignIn(scope: unknown = globalThis): ((url: string) => Promise<boolean>) | null {
  const bridge = (scope as { scholarcal?: ExternalSignInBridge } | undefined)?.scholarcal
  const open = bridge?.signInExternally
  if (typeof open !== 'function') return null
  return async (url: string) => {
    try {
      return (await open(url)) === true
    } catch {
      return false
    }
  }
}

export function isDesktopHandoff(searchParams: URLSearchParams): boolean {
  return searchParams.get(DESKTOP_HANDOFF_PARAM) === DESKTOP_HANDOFF_VALUE
}

/** Marks an OAuth callback URL so the browser hands the result back to the app. */
export function withDesktopHandoff(callbackUrl: string): string {
  const url = new URL(callbackUrl)
  url.searchParams.set(DESKTOP_HANDOFF_PARAM, DESKTOP_HANDOFF_VALUE)
  return url.toString()
}

/** The app link that carries the browser's OAuth result back to the desktop app. */
export function buildDesktopHandoffUrl(searchParams: URLSearchParams): string {
  const forwarded = new URLSearchParams()
  for (const name of DESKTOP_HANDOFF_FORWARDED_PARAMS) {
    const value = searchParams.get(name)
    if (value) forwarded.set(name, value)
  }
  const query = forwarded.toString()
  return query ? `${DESKTOP_AUTH_CALLBACK_URL}?${query}` : DESKTOP_AUTH_CALLBACK_URL
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** The browser tab's page: sends the result to the app and says where to look next. */
export function renderDesktopHandoffPage(appUrl: string, failed: boolean): string {
  const href = escapeHtml(appUrl)
  const heading = failed ? 'Sign-in didn’t finish' : 'Back to ScholarCal'
  const body = failed
    ? 'Return to the ScholarCal app to see what happened and try again.'
    : 'You’re signed in. ScholarCal will open on its own; if it doesn’t, use the button below. You can close this tab.'
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${href}">
<title>ScholarCal sign-in</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #070B14; color: #fff; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  main { max-width: 360px; padding: 24px; text-align: center; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { color: #b8c0d0; margin: 0 0 20px; }
  a { display: inline-block; padding: 10px 18px; border-radius: 10px; background: #fff; color: #000; text-decoration: none; font-weight: 600; }
</style>
</head>
<body>
<main>
  <h1>${heading}</h1>
  <p>${body}</p>
  <a href="${href}">Open ScholarCal</a>
</main>
</body>
</html>`
}
