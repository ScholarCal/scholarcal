import type { GmailMailbox } from '@/lib/integrations/gmailMailbox'
import type { GmailListResult, GmailRawMessage, GmailRawThread } from '@/lib/integrations/gmailInbox'
import type { McpToolCaller } from './calendar'

/**
 * Inbox automation calls made through Google's Gmail MCP server (SEC-015).
 *
 * Tools used: search_threads, get_message, get_thread, label_thread,
 * unlabel_thread and trash_thread. The server has no batch read and no
 * history feed, so a message list costs one call per page and a message read
 * one call per message. Gmail MCP also has no send: an email an agent writes
 * waits for the owner's Send click instead (SEC-014).
 */
type McpMessage = {
  id?: string
  threadId?: string
  snippet?: string
  subject?: string
  sender?: string
  toRecipients?: string[]
  ccRecipients?: string[]
  date?: string
  internalDate?: string | number
  plaintextBody?: string
  labelIds?: string[]
  attachments?: Array<{ id?: string; filename?: string; mimeType?: string }>
  attachmentIds?: string[]
  sizeEstimate?: number
}

type McpThread = { id?: string; messages?: McpMessage[]; messageCount?: number }

const SEARCH_PAGE_MAX = 50

function base64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function addressList(values: string[] | undefined): string | null {
  const list = (values ?? []).filter(Boolean)
  return list.length > 0 ? list.join(', ') : null
}

/**
 * A Gmail MCP message in the REST shape the automation code reads, so header
 * lookups, body extraction and the classifier work unchanged. Gmail MCP has no
 * Importance header, so every message reads as normal importance.
 */
export function mcpMessageToRaw(message: McpMessage): GmailRawMessage {
  const headers: Array<{ name: string; value: string }> = []
  if (message.sender) headers.push({ name: 'From', value: message.sender })
  const to = addressList(message.toRecipients)
  if (to) headers.push({ name: 'To', value: to })
  const cc = addressList(message.ccRecipients)
  if (cc) headers.push({ name: 'Cc', value: cc })
  if (message.subject) headers.push({ name: 'Subject', value: message.subject })
  if (message.date) headers.push({ name: 'Date', value: message.date })

  const attachments = message.attachments ?? []
  const parts = [
    { mimeType: 'text/plain', body: message.plaintextBody ? { data: base64Url(message.plaintextBody) } : {} },
    ...attachments.map((attachment) => ({ mimeType: attachment.mimeType ?? 'application/octet-stream', filename: attachment.filename, body: {} })),
  ]
  const internalDate = message.internalDate !== undefined
    ? String(message.internalDate)
    : message.date ? String(Date.parse(message.date)) : '0'

  return {
    id: message.id ?? '',
    threadId: message.threadId ?? '',
    labelIds: message.labelIds ?? [],
    snippet: message.snippet ?? '',
    payload: { headers, mimeType: attachments.length > 0 ? 'multipart/mixed' : 'multipart/alternative', parts },
    internalDate,
    sizeEstimate: message.sizeEstimate ?? 0,
  }
}

export class McpGmailMailbox implements GmailMailbox {
  readonly via = 'mcp' as const
  constructor(private readonly tools: McpToolCaller) {}

  async listMessages(opts: { maxResults?: number; pageToken?: string; query?: string }): Promise<GmailListResult> {
    const maxResults = Math.max(1, opts.maxResults ?? SEARCH_PAGE_MAX)
    const result = (await this.tools.callTool('search_threads', {
      pageSize: Math.min(SEARCH_PAGE_MAX, maxResults),
      view: 'THREAD_VIEW_MINIMAL',
      ...(opts.query ? { query: opts.query } : {}),
      ...(opts.pageToken ? { pageToken: opts.pageToken } : {}),
    })) as { threads?: McpThread[]; nextPageToken?: string; resultCountEstimate?: string | number }
    const messages = (result.threads ?? []).flatMap((thread) =>
      (thread.messages ?? []).filter((message) => message.id).map((message) => ({
        id: message.id as string,
        threadId: message.threadId ?? thread.id ?? '',
      })),
    )
    return {
      // Google paginates threads. Return the whole page so the next token
      // does not skip messages in a multi-message thread.
      messages,
      nextPageToken: result.nextPageToken ?? null,
      resultSizeEstimate: Number(result.resultCountEstimate ?? messages.length) || messages.length,
    }
  }

  async getMessages(ids: string[]): Promise<GmailRawMessage[]> {
    const out: GmailRawMessage[] = []
    for (const messageId of ids) {
      try {
        const message = (await this.tools.callTool('get_message', { messageId, messageFormat: 'PLAIN_TEXT' })) as McpMessage
        out.push(mcpMessageToRaw({ id: messageId, ...message }))
      } catch (error) {
        // Same rule as the REST batch read: one failed message does not fail the run.
        console.warn(`[gmail.mcp] get_message failed for ${messageId}: ${error instanceof Error ? error.message : 'unknown'}`)
      }
    }
    return out
  }

  async getThread(threadId: string): Promise<GmailRawThread> {
    const thread = (await this.tools.callTool('get_thread', { threadId, messageFormat: 'METADATA_ONLY' })) as McpThread
    return {
      id: thread.id ?? threadId,
      messages: (thread.messages ?? []).map((message) => ({
        id: message.id ?? '',
        threadId: message.threadId ?? threadId,
        labelIds: message.labelIds ?? [],
      })),
    }
  }

  async trashThread(threadId: string): Promise<void> {
    await this.tools.callTool('trash_thread', { threadId })
  }

  async modifyThread(threadId: string, options: { addLabelIds?: string[]; removeLabelIds?: string[] }): Promise<void> {
    const add = (options.addLabelIds ?? []).filter(Boolean)
    const remove = (options.removeLabelIds ?? []).filter(Boolean)
    if (add.length > 0) await this.tools.callTool('label_thread', { threadId, labelIds: add })
    if (remove.length > 0) await this.tools.callTool('unlabel_thread', { threadId, labelIds: remove })
  }

  async countThreads(query: string, maxItems: number): Promise<number> {
    const result = (await this.tools.callTool('search_threads', { query, pageSize: 1, view: 'THREAD_VIEW_IDS_ONLY' })) as {
      resultCountEstimate?: string | number
      threads?: unknown[]
    }
    const estimate = Number(result.resultCountEstimate ?? result.threads?.length ?? 0)
    return Math.min(Number.isFinite(estimate) ? estimate : 0, maxItems)
  }
}
