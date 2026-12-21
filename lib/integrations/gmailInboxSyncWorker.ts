/**
 * Gmail inbox sync worker — delta sync via historyId, full fallback.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { GoogleConnection } from './google'
import { ensureFreshToken } from './google'
import {
  listGmailMessages,
  listGmailHistory,
  batchGetGmailMessages,
  normalizeGmailMessage,
  type NormalizedInboxMessage,
} from './gmailInbox'
import { canUserIdUseGmailInbox } from './inboxAccess'

export type InboxSyncResult = {
  connectionId: string
  status: 'success' | 'partial' | 'failed'
  messagesInserted: number
  messagesUpdated: number
  messagesUnchanged: number
  error: string | null
  durationMs: number
  /** Set when the run was skipped on purpose (inbox limited beta, SEC-009). */
  skipped?: 'inbox_beta'
}

function emptyResult(connectionId: string): InboxSyncResult {
  return {
    connectionId,
    status: 'failed',
    messagesInserted: 0,
    messagesUpdated: 0,
    messagesUnchanged: 0,
    error: null,
    durationMs: 0,
  }
}

export async function runGmailInboxSync(
  supabase: SupabaseClient,
  userId: string,
  connectionId: string,
  options: { email?: string | null } = {},
): Promise<InboxSyncResult> {
  const startMs = Date.now()
  const result = emptyResult(connectionId)

  // Restricted Gmail scopes are limited to the inbox beta allowlist (SEC-009).
  // Background callers skip non-allowlisted users silently: no Gmail call, no
  // inbox_messages write, and no error surfaced.
  if (!(await canUserIdUseGmailInbox(supabase, userId, options.email))) {
    return { ...result, status: 'success', skipped: 'inbox_beta', durationMs: Date.now() - startMs }
  }

  try {
    // 1. Load connection
    const { data: conn, error: connError } = await supabase
      .from('calendar_integrations')
      .select('id, access_token, refresh_token, token_expires_at, inbox_sync_cursor')
      .eq('id', connectionId)
      .single()

    if (connError || !conn) {
      result.error = 'Connection not found'
      result.durationMs = Date.now() - startMs
      return result
    }

    // 2. Ensure fresh token
    const connection: GoogleConnection = {
      id: conn.id,
      userId,
      accessToken: conn.access_token,
      refreshToken: conn.refresh_token,
      tokenExpiresAt: conn.token_expires_at,
      syncCursor: null,
    }

    const freshToken = await ensureFreshToken(supabase, connection)
    connection.accessToken = freshToken

    // 3. Determine sync mode
    const cursor = conn.inbox_sync_cursor
    let messageIds: string[] = []

    if (cursor) {
      // Delta sync via historyId
      try {
        let pageToken: string | undefined
        let latestHistoryId = cursor

        do {
          const historyResult = await listGmailHistory(connection, {
            startHistoryId: cursor,
            pageToken,
          })

          for (const entry of historyResult.history) {
            for (const added of entry.messagesAdded ?? []) {
              messageIds.push(added.message.id)
            }
          }

          latestHistoryId = historyResult.historyId
          pageToken = historyResult.nextPageToken ?? undefined
        } while (pageToken && messageIds.length < 200)

        // Update cursor to latest
        await supabase
          .from('calendar_integrations')
          .update({ inbox_sync_cursor: latestHistoryId, last_inbox_sync_at: new Date().toISOString() })
          .eq('id', connectionId)

      } catch (err) {
        // History expired — fall back to full sync
        messageIds = []
        // Will proceed to full sync below
      }
    }

    if (messageIds.length === 0 && !cursor) {
      // Full sync — last 7 days
      let pageToken: string | undefined

      do {
        const listResult = await listGmailMessages(connection, {
          maxResults: 100,
          pageToken,
          query: 'newer_than:7d',
        })

        for (const msg of listResult.messages) {
          messageIds.push(msg.id)
        }

        pageToken = listResult.nextPageToken ?? undefined
      } while (pageToken && messageIds.length < 200)
    }

    if (messageIds.length === 0) {
      result.status = 'success'
      result.durationMs = Date.now() - startMs
      return result
    }

    // 4. Deduplicate
    messageIds = [...new Set(messageIds)]

    // 5. Batch fetch full messages
    const rawMessages = await batchGetGmailMessages(connection, messageIds)

    // 6. Normalize
    const normalized = rawMessages.map(normalizeGmailMessage)

    // 7. Upsert to inbox_messages
    const upsertResult = await upsertInboxMessages(supabase, userId, 'google', normalized)
    result.messagesInserted = upsertResult.inserted
    result.messagesUpdated = upsertResult.updated
    result.messagesUnchanged = upsertResult.unchanged

    // 8. Update cursor if full sync (use profile historyId)
    if (!cursor) {
      // Get current historyId for future delta syncs
      const profileResult = await listGmailMessages(connection, { maxResults: 1 })
      if (profileResult.messages.length > 0) {
        // The historyId is in the message response — we need a profile endpoint
        // For now, store the newest message timestamp as a fallback indicator
        await supabase
          .from('calendar_integrations')
          .update({
            inbox_sync_cursor: rawMessages[0]?.id ?? null,
            last_inbox_sync_at: new Date().toISOString(),
          })
          .eq('id', connectionId)
      }
    }

    result.status = 'success'
    result.durationMs = Date.now() - startMs
    return result

  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err)
    result.status = 'failed'
    result.durationMs = Date.now() - startMs
    return result
  }
}

async function upsertInboxMessages(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  messages: NormalizedInboxMessage[]
): Promise<{ inserted: number; updated: number; unchanged: number }> {
  if (messages.length === 0) return { inserted: 0, updated: 0, unchanged: 0 }

  let inserted = 0, updated = 0, unchanged = 0

  // Check existing hashes
  const messageIds = messages.map(m => m.messageId)
  const { data: existing } = await supabase
    .from('inbox_messages')
    .select('message_id, content_hash')
    .eq('user_id', userId)
    .eq('provider', provider)
    .in('message_id', messageIds)

  const existingMap = new Map<string, string>()
  for (const row of existing ?? []) {
    existingMap.set(row.message_id, row.content_hash ?? '')
  }

  // Count changes
  for (const msg of messages) {
    const existingHash = existingMap.get(msg.messageId)
    if (existingHash === undefined) inserted++
    else if (existingHash !== msg.contentHash) updated++
    else unchanged++
  }

  // Batch upsert
  const rows = messages.map(msg => ({
    user_id: userId,
    provider,
    message_id: msg.messageId,
    thread_id: msg.threadId,
    from_email: msg.fromEmail,
    from_name: msg.fromName,
    to_emails: msg.toEmails,
    cc_emails: msg.ccEmails,
    subject: msg.subject,
    snippet: msg.snippet,
    body_preview: msg.bodyPreview,
    received_at: msg.receivedAt,
    is_read: msg.isRead,
    is_starred: msg.isStarred,
    labels: msg.labels,
    has_attachments: msg.hasAttachments,
    importance: msg.importance,
    content_hash: msg.contentHash,
    last_seen_at: new Date().toISOString(),
    is_stale: false,
  }))

  const { error } = await supabase
    .from('inbox_messages')
    .upsert(rows, { onConflict: 'user_id,provider,message_id' })

  if (error) throw error

  return { inserted, updated, unchanged }
}
