import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canUseGmailInbox,
  canUserIdUseGmailInbox,
  INBOX_BETA_DEFAULT_USER_IDS,
  INBOX_BETA_ERROR,
  INBOX_CONTRACTS,
  inboxBetaResponseBody,
  stripRestrictedGmailScopes,
} from './inboxAccess'
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_MAIL_COMPOSE_SCOPE,
  GOOGLE_MAIL_MODIFY_SCOPE,
  GOOGLE_MAIL_READ_SCOPE,
  GOOGLE_MAIL_SCOPE,
} from './scopeCheck'

const ETHAN = '0df3238d-6eb0-4845-a91f-0662fe5ef876'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('canUseGmailInbox (SEC-009)', () => {
  it('TC-INBOXBETA-01: the owner id is allowlisted with no env configured', () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    expect(INBOX_BETA_DEFAULT_USER_IDS).toContain(ETHAN)
    expect(canUseGmailInbox({ id: ETHAN })).toBe(true)
  })

  it('TC-INBOXBETA-02: everyone else is denied by default', () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    expect(canUseGmailInbox({ id: 'someone-else', email: 'student@example.com' })).toBe(false)
    expect(canUseGmailInbox(null)).toBe(false)
    expect(canUseGmailInbox(undefined)).toBe(false)
    expect(canUseGmailInbox({})).toBe(false)
  })

  it('TC-INBOXBETA-03: env allowlist accepts ids and emails, comma separated, trimmed, case-insensitive', () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', ' user-a , Tester@Example.com,,')
    expect(canUseGmailInbox({ id: 'user-a' })).toBe(true)
    expect(canUseGmailInbox({ id: 'user-b', email: 'tester@example.com' })).toBe(true)
    expect(canUseGmailInbox({ id: 'user-b', email: 'other@example.com' })).toBe(false)
  })

  it('looks the email up through the admin API only when the allowlist has emails', async () => {
    const getUserById = vi.fn(async () => ({ data: { user: { email: 'tester@example.com' } } }))
    const client = { auth: { admin: { getUserById } } }

    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'user-a')
    expect(await canUserIdUseGmailInbox(client, 'user-b')).toBe(false)
    expect(getUserById).not.toHaveBeenCalled()
    expect(await canUserIdUseGmailInbox(client, 'user-a')).toBe(true)

    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'tester@example.com')
    expect(await canUserIdUseGmailInbox(client, 'user-b')).toBe(true)
    expect(getUserById).toHaveBeenCalledWith('user-b')
  })

  it('denies when the email lookup fails or the client has no admin API', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'tester@example.com')
    const failing = { auth: { admin: { getUserById: vi.fn(async () => { throw new Error('boom') }) } } }
    expect(await canUserIdUseGmailInbox(failing, 'user-b')).toBe(false)
    expect(await canUserIdUseGmailInbox({ from: vi.fn() }, 'user-b')).toBe(false)
  })

  it('strips only the restricted Gmail scopes', () => {
    expect(stripRestrictedGmailScopes([
      GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE, GOOGLE_MAIL_COMPOSE_SCOPE, GOOGLE_MAIL_READ_SCOPE, GOOGLE_MAIL_MODIFY_SCOPE,
    ])).toEqual([GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE, GOOGLE_MAIL_COMPOSE_SCOPE])
  })

  it('gates inbox contracts but never send/draft contracts', () => {
    for (const contract of ['inbox.read', 'inbox.clean', 'gmail.read', 'gmail.clean', 'email.reply']) {
      expect(INBOX_CONTRACTS.has(contract), contract).toBe(true)
    }
    for (const contract of ['gmail.send', 'email.send', 'email.draft', 'task.create']) {
      expect(INBOX_CONTRACTS.has(contract), contract).toBe(false)
    }
    expect(inboxBetaResponseBody()).toEqual({ error: INBOX_BETA_ERROR, code: 'INBOX_LIMITED_BETA' })
    expect(INBOX_BETA_ERROR).toBe('Inbox features are in limited beta')
  })
})
