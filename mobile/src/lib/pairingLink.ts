/**
 * Pairing links for privacy-safe contact connections.
 *
 * Instead of asking for NSContactsUsageDescription (which invites App Review
 * scrutiny and a "justify this" follow-up), users pair by scanning a QR code
 * or tapping a link. The flow:
 *
 *   1. User A generates a short-lived pairing code via the API.
 *   2. User B scans the QR / opens the link.
 *   3. If B has ScholarCal, the app deep-links straight to the pairing flow.
 *   4. If B does not, the universal link landing page redirects them to the
 *      App Store or website so they can install first, then pair.
 *
 * No address book, no contacts entry in App Privacy, nothing for review to
 * scrutinise. Saturn's model works the same way.
 */

import { postJson, API_ORIGIN } from './api'

/**
 * Always the public site, never `window.location.origin`.
 *
 * Inside the native app that origin is `capacitor://localhost`, so a link built
 * from it would encode `capacitor://localhost/pair/CODE` — a URL that means
 * nothing on anyone else's phone. A pairing link is by definition opened on a
 * different device, so it has to carry the address that device can reach.
 */
const WEB_ORIGIN = API_ORIGIN

export type PairingCode = {
  /** Short random code, e.g. "a3Bf9x" */
  code: string
  /** Full URL the other person opens */
  url: string
  /** When this code stops working */
  expiresAt: string
}

/**
 * Asks the server to create a short-lived pairing token.
 *
 * The token is a random string that expires in 15 minutes. Anyone who opens
 * the resulting URL — or scans the QR encoding it — triggers a mutual
 * contact-connection request between the generator and the opener.
 */
export async function generatePairingCode(): Promise<PairingCode> {
  const result = await postJson<{ code: string; expires_at: string }>(
    '/api/contacts/pair',
    {},
  )
  return {
    code: result.code,
    url: `${WEB_ORIGIN}/pair/${result.code}`,
    expiresAt: result.expires_at,
  }
}

/** Builds the pairing URL from a raw code, for display or QR encoding. */
export function pairingUrl(code: string): string {
  return `${WEB_ORIGIN}/pair/${code}`
}

/**
 * Accepts a pairing code that someone else generated.
 *
 * Called when the app opens via a `scholarcal://pair/{code}` deep link or
 * when a universal link routes through the web to the app.
 */
export async function acceptPairingCode(code: string): Promise<{ success: boolean; message: string }> {
  try {
    const result = await postJson<{ success: boolean; message?: string }>(
      `/api/contacts/pair/${encodeURIComponent(code)}/accept`,
      {},
    )
    return { success: result.success, message: result.message ?? 'Connected!' }
  } catch (cause) {
    return {
      success: false,
      message: cause instanceof Error ? cause.message : 'Could not accept this pairing link.',
    }
  }
}

/**
 * Builds a share payload for `navigator.share()` or the Capacitor Share plugin.
 *
 * Designed for iMessage, Instagram DMs, Snapchat, etc.
 */
export function pairingSharePayload(code: string, userName?: string): {
  title: string
  text: string
  url: string
} {
  const name = userName?.trim() || 'Someone'
  return {
    title: 'Join me on ScholarCal',
    text: `${name} wants to connect with you on ScholarCal — tap to pair calendars and agents.`,
    url: pairingUrl(code),
  }
}

/**
 * The public iCal URL other calendar apps subscribe to.
 *
 * Deliberately built here rather than reusing `lib/calendar/feedUrl.ts`:
 * `resolveAppOrigin()` there falls back to `window.location.origin`, which in
 * the app is `capacitor://localhost` — the exact bug that made every pairing
 * link unusable. A feed URL is pasted into Apple Calendar, so it must be an
 * address the rest of the world can reach.
 */
export function calendarFeedUrl(feedToken: string | null | undefined): string | null {
  if (!feedToken) return null
  return `${WEB_ORIGIN}/api/calendar/ical?token=${encodeURIComponent(feedToken)}`
}
