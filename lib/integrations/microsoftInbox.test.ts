import { describe, expect, it } from 'vitest'
import { normalizeOutlookMessage, type OutlookMessage } from './microsoftInbox'

function makeOutlookMessage(overrides: Partial<OutlookMessage> = {}): OutlookMessage {
  return {
    id: 'outlook-msg-001',
    conversationId: 'conv-001',
    subject: 'Test Subject',
    bodyPreview: 'Preview of the email body',
    body: { contentType: 'text', content: 'Full email body content' },
    from: { emailAddress: { name: 'Alice Smith', address: 'alice@outlook.com' } },
    toRecipients: [
      { emailAddress: { name: 'Bob', address: 'bob@outlook.com' } },
    ],
    ccRecipients: [
      { emailAddress: { name: 'Charlie', address: 'charlie@outlook.com' } },
    ],
    receivedDateTime: '2026-02-28T10:00:00Z',
    isRead: true,
    importance: 'normal',
    hasAttachments: false,
    flag: { flagStatus: 'notFlagged' },
    categories: ['Work'],
    ...overrides,
  }
}

describe('normalizeOutlookMessage', () => {
  it('TC-MI-01: full message → all fields mapped', () => {
    const result = normalizeOutlookMessage(makeOutlookMessage())
    expect(result.messageId).toBe('outlook-msg-001')
    expect(result.threadId).toBe('conv-001')
    expect(result.fromEmail).toBe('alice@outlook.com')
    expect(result.fromName).toBe('Alice Smith')
    expect(result.toEmails).toEqual(['bob@outlook.com'])
    expect(result.ccEmails).toEqual(['charlie@outlook.com'])
    expect(result.subject).toBe('Test Subject')
    expect(result.snippet).toBe('Preview of the email body')
    expect(result.bodyPreview).toBe('Full email body content')
    expect(result.receivedAt).toBe('2026-02-28T10:00:00Z')
    expect(result.isRead).toBe(true)
    expect(result.labels).toEqual(['Work'])
    expect(result.hasAttachments).toBe(false)
    expect(result.importance).toBe('normal')
    expect(result.contentHash).toBeTruthy()
    expect(result.contentHash.length).toBe(32)
  })

  it('TC-MI-02: flagged message → isStarred=true', () => {
    const result = normalizeOutlookMessage(
      makeOutlookMessage({ flag: { flagStatus: 'flagged' } })
    )
    expect(result.isStarred).toBe(true)
  })

  it('TC-MI-03: not flagged → isStarred=false', () => {
    const result = normalizeOutlookMessage(
      makeOutlookMessage({ flag: { flagStatus: 'notFlagged' } })
    )
    expect(result.isStarred).toBe(false)
  })

  it('TC-MI-04: importance high → importance high', () => {
    const result = normalizeOutlookMessage(
      makeOutlookMessage({ importance: 'high' })
    )
    expect(result.importance).toBe('high')
  })

  it('TC-MI-05: missing from → empty string fromEmail', () => {
    const msg = makeOutlookMessage()
    // Simulate missing from
    ;(msg as any).from = undefined
    const result = normalizeOutlookMessage(msg)
    expect(result.fromEmail).toBe('')
    expect(result.fromName).toBeNull()
  })

  it('TC-MI-06: content hash is stable for same input', () => {
    const msg = makeOutlookMessage()
    const result1 = normalizeOutlookMessage(msg)
    const result2 = normalizeOutlookMessage(msg)
    expect(result1.contentHash).toBe(result2.contentHash)
  })
})
