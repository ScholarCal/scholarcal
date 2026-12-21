import { getMailAgentSenderName } from '@/lib/mail/agentDisclosure'
import { fetchAuthUser } from '@/lib/auth/authUserLookup'

/**
 * Resolving the sign-off placeholder before an email goes out.
 *
 * The assistant's prompt asks the model to end a body with `[Your name]`, on the
 * understanding that something substitutes the real name before sending. That
 * substitution lived inside the assistant route and covered only the direct
 * send_email and draft_email intents — so an email composed through a *workflow*
 * kept the placeholder, and on 2026-08-14 one was delivered to a real recipient
 * reading "Cool regards, [Your name]".
 *
 * MAIL-013 already forbids this: a signature must resolve to a real display
 * name, and a literal placeholder must not be sent. This module exists so the
 * rule is enforced at the last point before send rather than at each call site
 * that happens to remember it.
 */

/** Matches the placeholder in the shapes a model actually emits. */
const SIGNATURE_PLACEHOLDER = /\[\s*your\s+name\s*\]/gi

/**
 * Replace the placeholder with `senderName`, or remove it if the name is
 * unknown.
 *
 * Removing rather than leaving it is the important half. The previous helper
 * returned the body untouched when it could not resolve a name, which is
 * precisely when the placeholder ships. An unsigned sign-off reads as slightly
 * abrupt; a signed one reading "[Your name]" reads as broken software.
 */
export function resolveEmailSignature(body: string, senderName: string | null | undefined): string {
  if (!body) return body

  const name = senderName?.trim()
  if (name) return body.replace(SIGNATURE_PLACEHOLDER, name)

  // No name to use: drop the placeholder, and take the line with it when that is
  // all the line held, so the body does not end on a stray blank line.
  return body
    .split('\n')
    .filter((line) => line.replace(SIGNATURE_PLACEHOLDER, '').trim() !== '' || line.trim() === '')
    .map((line) => line.replace(SIGNATURE_PLACEHOLDER, '').trimEnd())
    .join('\n')
    .replace(/\n{3,}$/, '\n')
    .trimEnd()
}

/**
 * The name to sign as, for a given user id.
 *
 * Reads the auth user, because that is where the name actually lives:
 * `raw_user_meta_data.full_name`, the same field Settings writes and that
 * invitations and agent replies already read. An earlier version of this went
 * to a `profiles` table, which does not exist in this database — the lookup
 * threw, the name resolved to null, and an email went out with its sign-off
 * silently removed.
 *
 * Keyed on the id rather than the session because workflow steps run from a
 * background dispatcher, sometimes under a service-role client with nobody
 * signed in. The admin lookup is tried first for exactly that case, then the
 * session, then a service-role client built from the environment.
 *
 * Every path is defensive: an unresolvable name returns null, and the caller
 * removes the placeholder rather than shipping it.
 */
export async function resolveSenderNameForUser(
  supabase: unknown,
  userId: string,
): Promise<string | null> {
  // The three-client fallback chain that used to live here is now shared: the
  // roster in /api/unified/events and the negotiator's contact lookup need the
  // same thing, and each had its own broken copy.
  const user = await fetchAuthUser(supabase, userId)
  if (!user) return null
  return getMailAgentSenderName(user as Parameters<typeof getMailAgentSenderName>[0])
}

/** True when a body still carries a placeholder — the thing that must never send. */
export function hasUnresolvedSignature(body: string | null | undefined): boolean {
  if (!body) return false
  SIGNATURE_PLACEHOLDER.lastIndex = 0
  return SIGNATURE_PLACEHOLDER.test(body)
}
