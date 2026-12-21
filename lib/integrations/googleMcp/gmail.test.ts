import { describe, expect, it, vi } from 'vitest'
import { McpGmailMailbox, mcpMessageToRaw } from './gmail'

function caller(answer: (name: string, args: Record<string, unknown>) => unknown) {
  return { callTool: vi.fn(async (name: string, args: Record<string, unknown>) => answer(name, args)) }
}

describe('mcpMessageToRaw', () => {
  it('builds the REST shape the inbox automations read', () => {
    const raw = mcpMessageToRaw({
      id: 'm1',
      threadId: 't1',
      sender: 'Prof Lee <lee@school.edu>',
      toRecipients: ['me@x.com'],
      ccRecipients: ['ta@school.edu'],
      subject: 'Exam moved',
      date: 'Wed, 25 Nov 2026 14:00:00 +0000',
      plaintextBody: 'See you Friday',
      labelIds: ['INBOX'],
      attachments: [{ filename: 'syllabus.pdf', mimeType: 'application/pdf' }],
    })
    expect(raw.id).toBe('m1')
    expect(raw.payload.headers).toEqual(expect.arrayContaining([
      { name: 'From', value: 'Prof Lee <lee@school.edu>' },
      { name: 'To', value: 'me@x.com' },
      { name: 'Cc', value: 'ta@school.edu' },
      { name: 'Subject', value: 'Exam moved' },
    ]))
    expect(raw.payload.mimeType).toBe('multipart/mixed')
    const text = raw.payload.parts?.[0]
    expect(Buffer.from(String((text?.body as { data?: string }).data), 'base64url').toString('utf8')).toBe('See you Friday')
    expect(raw.internalDate).toBe(String(Date.parse('Wed, 25 Nov 2026 14:00:00 +0000')))
  })
})

describe('McpGmailMailbox', () => {
  it('preserves message overflow before advancing to the next thread page', async () => {
    const tools = caller(() => ({
      threads: [{ id: 't1', messages: [{ id: 'm1' }, { id: 'm2', threadId: 't1' }] }, { id: 't2', messages: [{ id: 'm3' }] }],
      nextPageToken: 'next',
      resultCountEstimate: '40',
    }))
    const result = await new McpGmailMailbox(tools).listMessages({ maxResults: 2, query: 'in:inbox' })
    expect(result).toEqual({ messages: [{ id: 'm1', threadId: 't1' }, { id: 'm2', threadId: 't1' }, { id: 'm3', threadId: 't2' }], nextPageToken: 'next', resultSizeEstimate: 40 })
    expect(tools.callTool).toHaveBeenCalledWith('search_threads', expect.objectContaining({ query: 'in:inbox', pageSize: 2 }))
  })

  it('skips a message that fails to load, like the REST batch read', async () => {
    const tools = caller((_name, args) => {
      if (args.messageId === 'bad') throw new Error('not found')
      return { subject: 'Hi' }
    })
    const messages = await new McpGmailMailbox(tools).getMessages(['good', 'bad'])
    expect(messages.map((message) => message.id)).toEqual(['good'])
  })

  it('adds and removes labels with separate calls and skips empty ones', async () => {
    const tools = caller(() => ({}))
    await new McpGmailMailbox(tools).modifyThread('t1', { addLabelIds: ['L1'], removeLabelIds: [] })
    expect(tools.callTool).toHaveBeenCalledTimes(1)
    expect(tools.callTool).toHaveBeenCalledWith('label_thread', { threadId: 't1', labelIds: ['L1'] })
  })

  it('counts threads from Google\'s estimate, capped', async () => {
    const tools = caller(() => ({ resultCountEstimate: 900 }))
    await expect(new McpGmailMailbox(tools).countThreads('in:inbox', 500)).resolves.toBe(500)
  })
})
