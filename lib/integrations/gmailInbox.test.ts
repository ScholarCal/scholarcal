import { describe, expect, it } from 'vitest'
import {
  parseEmailAddress,
  extractTextBody,
  normalizeGmailMessage,
  type GmailRawMessage,
} from './gmailInbox'

describe('parseEmailAddress', () => {
  it('TC-GI-01: "John Doe <john@example.com>" → name + email', () => {
    const result = parseEmailAddress('John Doe <john@example.com>')
    expect(result.email).toBe('john@example.com')
    expect(result.name).toBe('John Doe')
  })

  it('TC-GI-02: plain "john@example.com" → email only, name null', () => {
    const result = parseEmailAddress('john@example.com')
    expect(result.email).toBe('john@example.com')
    expect(result.name).toBeNull()
  })

  it('TC-GI-03: quoted name "Quoted Name" <q@x.com> → strips quotes', () => {
    const result = parseEmailAddress('"Quoted Name" <q@x.com>')
    expect(result.email).toBe('q@x.com')
    expect(result.name).toBe('Quoted Name')
  })

  it('TC-GI-04: email is lowercased', () => {
    const result = parseEmailAddress('Alice <ALICE@EXAMPLE.COM>')
    expect(result.email).toBe('alice@example.com')
  })
})

describe('extractTextBody', () => {
  it('TC-GI-05: single-part text/plain → decoded text', () => {
    const body = Buffer.from('Hello, World!').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const result = extractTextBody({
      mimeType: 'text/plain',
      headers: [],
      body: { data: body },
    })
    expect(result).toBe('Hello, World!')
  })

  it('TC-GI-06: multipart with text/plain part → extracted', () => {
    const plainData = Buffer.from('Plain text content').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const htmlData = Buffer.from('<p>HTML content</p>').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

    const result = extractTextBody({
      mimeType: 'multipart/alternative',
      headers: [],
      parts: [
        { mimeType: 'text/plain', body: { data: plainData } },
        { mimeType: 'text/html', body: { data: htmlData } },
      ],
    })
    expect(result).toBe('Plain text content')
  })

  it('TC-GI-07: HTML-only fallback → tags stripped', () => {
    const htmlData = Buffer.from('<p>Hello <b>World</b></p>').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

    const result = extractTextBody({
      mimeType: 'multipart/alternative',
      headers: [],
      parts: [
        { mimeType: 'text/html', body: { data: htmlData } },
      ],
    })
    expect(result).toContain('Hello')
    expect(result).toContain('World')
    expect(result).not.toContain('<b>')
    expect(result).not.toContain('<p>')
  })

  it('TC-GI-08: empty payload → null', () => {
    const result = extractTextBody({
      mimeType: 'multipart/mixed',
      headers: [],
      parts: [],
    })
    expect(result).toBeNull()
  })

  it('TC-GI-09: single-part HTML body (no parts array) → stripped', () => {
    const htmlData = Buffer.from('<div>Content &amp; more</div>').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

    const result = extractTextBody({
      mimeType: 'text/html',
      headers: [],
      body: { data: htmlData },
    })
    expect(result).toContain('Content & more')
    expect(result).not.toContain('<div>')
  })
})

describe('normalizeGmailMessage', () => {
  function makeRawMessage(overrides: Partial<GmailRawMessage> = {}): GmailRawMessage {
    const plainBody = Buffer.from('Email body text').toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

    return {
      id: 'msg-001',
      threadId: 'thread-001',
      labelIds: ['INBOX'],
      snippet: 'Email body text',
      payload: {
        headers: [
          { name: 'From', value: 'Alice <alice@example.com>' },
          { name: 'To', value: 'bob@example.com' },
          { name: 'Cc', value: 'charlie@example.com' },
          { name: 'Subject', value: 'Test Subject' },
        ],
        mimeType: 'text/plain',
        body: { data: plainBody },
      },
      internalDate: '1709136000000', // 2024-02-28T12:00:00Z
      sizeEstimate: 1234,
      ...overrides,
    }
  }

  it('TC-GI-10: full message → all fields mapped', () => {
    const result = normalizeGmailMessage(makeRawMessage())
    expect(result.messageId).toBe('msg-001')
    expect(result.threadId).toBe('thread-001')
    expect(result.fromEmail).toBe('alice@example.com')
    expect(result.fromName).toBe('Alice')
    expect(result.toEmails).toEqual(['bob@example.com'])
    expect(result.ccEmails).toEqual(['charlie@example.com'])
    expect(result.subject).toBe('Test Subject')
    expect(result.snippet).toBe('Email body text')
    expect(result.bodyPreview).toBe('Email body text')
    expect(result.receivedAt).toBeTruthy()
    expect(result.labels).toEqual(['INBOX'])
    expect(result.contentHash).toBeTruthy()
    expect(result.contentHash.length).toBe(32) // MD5 hex
  })

  it('TC-GI-11: unread message → isRead=false', () => {
    const result = normalizeGmailMessage(makeRawMessage({ labelIds: ['INBOX', 'UNREAD'] }))
    expect(result.isRead).toBe(false)
  })

  it('TC-GI-12: read message (no UNREAD label) → isRead=true', () => {
    const result = normalizeGmailMessage(makeRawMessage({ labelIds: ['INBOX'] }))
    expect(result.isRead).toBe(true)
  })

  it('TC-GI-13: starred message → isStarred=true', () => {
    const result = normalizeGmailMessage(makeRawMessage({ labelIds: ['INBOX', 'STARRED'] }))
    expect(result.isStarred).toBe(true)
  })

  it('TC-GI-14: message with Importance header → correct importance', () => {
    const raw = makeRawMessage()
    raw.payload.headers.push({ name: 'Importance', value: 'high' })
    const result = normalizeGmailMessage(raw)
    expect(result.importance).toBe('high')
  })

  it('TC-GI-15: message with X-Priority 5 → importance low', () => {
    const raw = makeRawMessage()
    raw.payload.headers.push({ name: 'X-Priority', value: '5' })
    const result = normalizeGmailMessage(raw)
    expect(result.importance).toBe('low')
  })

  it('TC-GI-16: content hash is stable for same input', () => {
    const raw = makeRawMessage()
    const result1 = normalizeGmailMessage(raw)
    const result2 = normalizeGmailMessage(raw)
    expect(result1.contentHash).toBe(result2.contentHash)
  })
})
