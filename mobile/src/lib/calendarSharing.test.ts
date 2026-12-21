import { describe, expect, it } from 'vitest'
import {
  canManageMember,
  canShareCalendar,
  describeRole,
  inviteOutcome,
  looksLikeEmail,
  roleLabel,
  rosterEntryLabel,
  roleWithArticle,
  type RosterEntry,
} from './calendarSharing'

describe('canShareCalendar', () => {
  it('TC-SHARE-1: only an owner may invite', () => {
    // Editors write events. Deciding who else may see them is a different
    // power, and the web gates it the same way.
    expect(canShareCalendar('owner')).toBe(true)
    expect(canShareCalendar('editor')).toBe(false)
    expect(canShareCalendar('viewer')).toBe(false)
    expect(canShareCalendar(null)).toBe(false)
    expect(canShareCalendar(undefined)).toBe(false)
  })
})

describe('role wording', () => {
  it('TC-SHARE-2: reads as a sentence', () => {
    expect(roleWithArticle('editor')).toBe('an editor')
    expect(roleWithArticle('viewer')).toBe('a viewer')
    expect(roleLabel('viewer')).toBe('viewer')
  })

  it('TC-SHARE-3: says what each role can actually do', () => {
    expect(describeRole('viewer')).toBe('Can see events, but not change them')
    expect(describeRole('editor')).toBe('Can add and change events')
  })
})

describe('looksLikeEmail', () => {
  it('TC-SHARE-4: catches the obvious typo without trying to be a spec', () => {
    expect(looksLikeEmail('hanna@example.com')).toBe(true)
    expect(looksLikeEmail('  hanna@example.com  ')).toBe(true)
    expect(looksLikeEmail('hanna')).toBe(false)
    expect(looksLikeEmail('hanna@example')).toBe(false)
    expect(looksLikeEmail('two words@example.com')).toBe(false)
    expect(looksLikeEmail('')).toBe(false)
  })
})

describe('inviteOutcome', () => {
  const base = { email: 'hanna@example.com', role: 'viewer' as const, linkCopied: true }

  it('TC-SHARE-5: a sent email is the only case that claims delivery', () => {
    const outcome = inviteOutcome({ ...base, delivery: 'sent' })
    expect(outcome.delivered).toBe(true)
    expect(outcome.title).toBe('Invitation emailed')
    expect(outcome.detail).toContain('invited as a viewer')
  })

  it('TC-SHARE-6: no connected mailbox tells them to send it themselves', () => {
    // Saying "invited" here leaves someone waiting for a reply that cannot
    // come, because nothing was ever sent.
    const outcome = inviteOutcome({ ...base, delivery: 'not_connected' })
    expect(outcome.delivered).toBe(false)
    expect(outcome.detail).toContain('Connect Gmail or Outlook')
    expect(outcome.detail).toContain('yourself')
  })

  it('TC-SHARE-7: a failed send says so rather than going quiet', () => {
    const outcome = inviteOutcome({ ...base, delivery: 'failed' })
    expect(outcome.delivered).toBe(false)
    expect(outcome.detail).toContain('Email delivery failed')
  })

  it('TC-SHARE-8: an unrecognised delivery status is treated as not delivered', () => {
    // Failing open here would be a false reassurance, so anything unknown
    // falls back to "created, send it yourself".
    const outcome = inviteOutcome({ ...base, delivery: undefined })
    expect(outcome.delivered).toBe(false)
    expect(outcome.detail).toContain('hanna@example.com')
  })

  it('TC-SHARE-9: a link-only invite never names a recipient', () => {
    const outcome = inviteOutcome({ email: null, role: 'editor', delivery: undefined, linkCopied: true })
    expect(outcome.detail).toBe('A one-time editor link is ready to share. The link was copied.')
  })

  it('TC-SHARE-10: it does not claim to have copied a link it could not copy', () => {
    // Clipboard access can be refused in a web view; promising a copy that did
    // not happen sends someone hunting for a link they do not have.
    const outcome = inviteOutcome({ ...base, delivery: 'sent', linkCopied: false })
    expect(outcome.detail).not.toContain('copied')
  })
})

describe('rosterEntryLabel', () => {
  it('TC-SHARE-11: an accepted member reads as their role', () => {
    expect(rosterEntryLabel({
      kind: 'member', userId: 'u1', email: 'h@example.com', role: 'viewer', acceptedAt: '2026-09-20',
    })).toEqual({ title: 'h@example.com', detail: 'viewer' })
  })

  it('TC-SHARE-12: you are marked, so the roster is readable at a glance', () => {
    expect(rosterEntryLabel({
      kind: 'member', userId: 'u1', email: 'me@example.com', role: 'owner', acceptedAt: '2026-09-20', isSelf: true,
    }).detail).toBe('owner · you')
  })

  it('TC-SHARE-13: a pending invitation is not shown as a member', () => {
    // Otherwise a share looks like it worked before anyone has accepted.
    expect(rosterEntryLabel({ kind: 'invitation', id: 'i1', email: 'h@example.com', role: 'viewer' }).detail)
      .toBe('viewer · invited')
  })

  it('TC-SHARE-14: an unbound link is named as one rather than rendered blank', () => {
    // It is redeemable by whoever opens it — the case where a relay address
    // once took a seat meant for someone else.
    expect(rosterEntryLabel({ kind: 'invitation', id: 'i1', email: null, role: 'editor', isOpenLink: true }))
      .toEqual({ title: 'Anyone with the link', detail: 'editor · open link, not yet claimed' })
  })
})

describe('canManageMember', () => {
  const member = (over: Partial<Extract<RosterEntry, { kind: 'member' }>> = {}): RosterEntry =>
    ({ kind: 'member', userId: 'u1', email: 'h@example.com', role: 'viewer', ...over })

  it('TC-SHARE-15: only an owner manages the roster', () => {
    expect(canManageMember('owner', member())).toBe(true)
    expect(canManageMember('editor', member())).toBe(false)
    expect(canManageMember('viewer', member())).toBe(false)
  })

  it('TC-SHARE-16: the owner is not removable, not even by themselves', () => {
    // A calendar with no owner has nobody who can administer it. Deleting the
    // calendar is what leaving it entirely actually means.
    expect(canManageMember('owner', member({ isOwner: true, isSelf: true }))).toBe(false)
  })

  it('TC-SHARE-17: a pending invitation is always revocable by the owner', () => {
    expect(canManageMember('owner', { kind: 'invitation', id: 'i1', email: null, role: 'viewer' })).toBe(true)
  })
})
