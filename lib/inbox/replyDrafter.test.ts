import { describe, expect, it } from 'vitest'
import {
  buildReplyPrompt,
  parseReplyResponse,
  type OriginalMessage,
  type UserContext,
} from './replyDrafter'

const originalMessage: OriginalMessage = {
  fromEmail: 'alice@example.com',
  fromName: 'Alice',
  subject: 'Budget Review',
  bodyPreview: 'Please take a look at the attached budget spreadsheet.',
  receivedAt: '2026-02-28T10:00:00Z',
}

const userContext: UserContext = {
  userName: 'Bob',
  userEmail: 'bob@example.com',
  role: 'Engineering Lead',
}

describe('buildReplyPrompt', () => {
  it('TC-RD-01: includes original message details', () => {
    const prompt = buildReplyPrompt(originalMessage, userContext, [])
    expect(prompt).toContain('Alice')
    expect(prompt).toContain('alice@example.com')
    expect(prompt).toContain('Budget Review')
    expect(prompt).toContain('Please take a look')
    expect(prompt).toContain('2026-02-28T10:00:00Z')
  })

  it('TC-RD-02: includes user context with role', () => {
    const prompt = buildReplyPrompt(originalMessage, userContext, [])
    expect(prompt).toContain('Bob')
    expect(prompt).toContain('bob@example.com')
    expect(prompt).toContain('Engineering Lead')
  })

  it('TC-RD-03: includes thread history when provided', () => {
    const threads = ['Previous message 1', 'Previous message 2', 'Previous message 3', 'Previous message 4']
    const prompt = buildReplyPrompt(originalMessage, userContext, threads)
    expect(prompt).toContain('Thread context:')
    // Should only include last 3 entries
    expect(prompt).toContain('Previous message 2')
    expect(prompt).toContain('Previous message 3')
    expect(prompt).toContain('Previous message 4')
    expect(prompt).not.toContain('Previous message 1')
  })

  it('TC-RD-04: includes instructions when provided', () => {
    const prompt = buildReplyPrompt(originalMessage, userContext, [], 'Be concise and decline the meeting')
    expect(prompt).toContain('User instructions: Be concise and decline the meeting')
  })

  it('TC-RD-05: omits thread context and instructions when empty', () => {
    const prompt = buildReplyPrompt(originalMessage, userContext, [])
    expect(prompt).not.toContain('Thread context:')
    expect(prompt).not.toContain('User instructions:')
  })
})

describe('parseReplyResponse', () => {
  it('TC-RD-06: valid JSON → DraftReply', () => {
    const response = '{"subject":"Re: Budget Review","body":"Thanks Alice, I will review it.","suggestedTone":"formal"}'
    const result = parseReplyResponse(response)
    expect(result).not.toBeNull()
    expect(result!.subject).toBe('Re: Budget Review')
    expect(result!.body).toBe('Thanks Alice, I will review it.')
    expect(result!.suggestedTone).toBe('formal')
    expect(result!.to).toEqual([]) // filled by caller
  })

  it('TC-RD-07: invalid JSON → null', () => {
    expect(parseReplyResponse('totally not json')).toBeNull()
  })

  it('TC-RD-08: missing fields → defaults', () => {
    const response = '{}'
    const result = parseReplyResponse(response)
    expect(result).not.toBeNull()
    expect(result!.subject).toBe('Re:')
    expect(result!.body).toBe('')
    expect(result!.suggestedTone).toBe('formal')
  })

  it('TC-RD-09: invalid tone → defaults to formal', () => {
    const response = '{"subject":"Re: Test","body":"Hello","suggestedTone":"angry"}'
    const result = parseReplyResponse(response)
    expect(result).not.toBeNull()
    expect(result!.suggestedTone).toBe('formal')
  })
})
