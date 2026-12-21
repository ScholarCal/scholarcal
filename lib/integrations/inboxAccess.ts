/**
 * Gmail inbox limited beta (SEC-009).
 *
 * gmail.readonly and gmail.modify are RESTRICTED Google scopes: shipping them to
 * the public needs a paid CASA assessment. Until that is done, only allowlisted
 * users (the owner's dev account plus Google Console test users) may request
 * those scopes or use inbox features (sync, triage, cleanup, inbox reads).
 * Sending and drafting mail (gmail.send / gmail.compose) stay available to all.
 *
 * Kept in its own module on purpose: many tests vi.mock other integration
 * modules wholesale, and a new export there would be missing from their mocks.
 */
import { GOOGLE_MAIL_MODIFY_SCOPE, GOOGLE_MAIL_READ_SCOPE } from './scopeCheck'

/** Ethan's ScholarCal account: allowlisted even when the env var is unset. */
export const INBOX_BETA_DEFAULT_USER_IDS: readonly string[] = ['0df3238d-6eb0-4845-a91f-0662fe5ef876']

export const INBOX_BETA_ERROR = 'Inbox features are in limited beta'
export const INBOX_BETA_CODE = 'INBOX_LIMITED_BETA'

/** Google scopes that require CASA and are therefore allowlist-only. */
export const RESTRICTED_GMAIL_SCOPES: readonly string[] = [GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE]

/**
 * Automation contracts that read or change the user's mailbox / synced inbox.
 * Send and draft contracts (gmail.send, email.send, email.draft) are not here.
 */
export const INBOX_CONTRACTS: ReadonlySet<string> = new Set([
  'inbox.read',
  'inbox.classify',
  'inbox.clean',
  'inbox.archive',
  'inbox.delete',
  'gmail.read',
  'gmail.clean',
  'email.reply',
  'email.draft_reply',
])

export type InboxAccessUser = { id?: string | null; email?: string | null } | null | undefined

function parseAllowlist(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  )
}

function envAllowlist(): Set<string> {
  return parseAllowlist(process.env.GMAIL_INBOX_ALLOWLIST)
}

/** True when the user may request restricted Gmail scopes and use inbox features. */
export function canUseGmailInbox(user: InboxAccessUser): boolean {
  if (!user) return false
  const id = user.id?.trim().toLowerCase() || null
  const email = user.email?.trim().toLowerCase() || null
  if (id && INBOX_BETA_DEFAULT_USER_IDS.includes(id)) return true
  const allowlist = envAllowlist()
  if (id && allowlist.has(id)) return true
  if (email && allowlist.has(email)) return true
  return false
}

/** Whether any allowlist entry is an email (so an id-only check may be incomplete). */
export function inboxAllowlistHasEmails(): boolean {
  for (const entry of envAllowlist()) if (entry.includes('@')) return true
  return false
}

type AdminCapableClient = {
  auth?: { admin?: { getUserById?: (id: string) => Promise<{ data: { user: { email?: string | null } | null } | null }> } }
}

/**
 * Server-side check when only a user id is at hand (API-key routes, workers,
 * automation executor). Looks the email up through the service-role admin API
 * only when the allowlist actually contains emails; any lookup failure denies.
 */
export async function canUserIdUseGmailInbox(
  client: unknown,
  userId: string,
  email?: string | null,
): Promise<boolean> {
  if (canUseGmailInbox({ id: userId, email })) return true
  if (email || !inboxAllowlistHasEmails()) return false
  try {
    const getUserById = (client as AdminCapableClient)?.auth?.admin?.getUserById
    if (typeof getUserById !== 'function') return false
    const { data } = await getUserById.call((client as AdminCapableClient).auth!.admin, userId)
    return canUseGmailInbox({ id: userId, email: data?.user?.email ?? null })
  } catch {
    return false
  }
}

/** Drop gmail.readonly / gmail.modify from a scope list (non-allowlisted users). */
export function stripRestrictedGmailScopes(scopes: readonly string[]): string[] {
  return scopes.filter((scope) => !RESTRICTED_GMAIL_SCOPES.includes(scope))
}

export function inboxBetaResponseBody() {
  return { error: INBOX_BETA_ERROR, code: INBOX_BETA_CODE }
}

export class InboxBetaError extends Error {
  readonly code = INBOX_BETA_CODE
  constructor() {
    super(INBOX_BETA_ERROR)
    this.name = 'InboxBetaError'
  }
}
