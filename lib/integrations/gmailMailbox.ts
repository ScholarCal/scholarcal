import type { GoogleConnection } from './google'
import {
  batchGetGmailMessages,
  getGmailThread,
  listGmailMessages,
  modifyGmailThread,
  trashGmailThread,
  type GmailListResult,
  type GmailRawMessage,
  type GmailRawThread,
} from './gmailInbox'

/**
 * The Gmail operations inbox automations need (SEC-015).
 *
 * The REST mailbox wraps the existing helpers unchanged. The MCP mailbox in
 * lib/integrations/googleMcp/gmail.ts answers the same calls through Google's
 * Gmail MCP server, so the automation code does not care which one it has.
 */
export interface GmailMailbox {
  readonly via: 'rest' | 'mcp'
  listMessages(opts: { maxResults?: number; pageToken?: string; query?: string }): Promise<GmailListResult>
  getMessages(ids: string[]): Promise<GmailRawMessage[]>
  getThread(threadId: string): Promise<GmailRawThread>
  trashThread(threadId: string): Promise<void>
  modifyThread(threadId: string, options: { addLabelIds?: string[]; removeLabelIds?: string[] }): Promise<void>
  /** How many threads match. The MCP mailbox answers from Google's estimate in one call. */
  countThreads(query: string, maxItems: number): Promise<number>
}

export class RestGmailMailbox implements GmailMailbox {
  readonly via = 'rest' as const
  constructor(private readonly connection: GoogleConnection) {}

  listMessages(opts: { maxResults?: number; pageToken?: string; query?: string }) {
    return listGmailMessages(this.connection, opts)
  }
  getMessages(ids: string[]) {
    return batchGetGmailMessages(this.connection, ids)
  }
  getThread(threadId: string) {
    return getGmailThread(this.connection, threadId)
  }
  trashThread(threadId: string) {
    return trashGmailThread(this.connection, threadId)
  }
  modifyThread(threadId: string, options: { addLabelIds?: string[]; removeLabelIds?: string[] }) {
    return modifyGmailThread(this.connection, threadId, options)
  }
  async countThreads(query: string, maxItems: number): Promise<number> {
    const threadIds = new Set<string>()
    let pageToken: string | undefined
    while (threadIds.size < maxItems) {
      const listed = await listGmailMessages(this.connection, {
        maxResults: Math.min(500, maxItems - threadIds.size),
        pageToken,
        query,
      })
      for (const row of listed.messages) threadIds.add(row.threadId)
      if (!listed.nextPageToken || listed.messages.length === 0) break
      pageToken = listed.nextPageToken
    }
    return threadIds.size
  }
}
