/**
 * Outlook inbox sync worker — delta sync via deltaLink, full fallback.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { MicrosoftConnection } from './types'
import {
  listOutlookMessages,
  listOutlookMessagesDelta,
  normalizeOutlookMessage,
  type OutlookMessage,
  type NormalizedInboxMessage,
} from './microsoftInbox'

export type InboxSyncResult = {
  connectionId: string
  status: 'success' | 'partial' | 'failed'
  messagesInserted: number
  messagesUpdated: number
  messagesUnchanged: number
  error: string | null
  durationMs: number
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

export async function runOutlookInboxSync(
  supabase: SupabaseClient,
  userId: string,
  connectionId: string
): Promise<InboxSyncResult> {
  const startMs = Date.now()
  const result = emptyResult(connectionId)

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

    const connection: MicrosoftConnection = {
      id: conn.id,
      userId,
      accessToken: conn.access_token,
      refreshToken: conn.refresh_token,
      tokenExpiresAt: conn.token_expires_at,
      syncCursor: conn.inbox_sync_cursor,
      tenantId: null,
    }

    // 2. Determine sync mode
    const cursor = conn.inbox_sync_cursor
    const allMessages: OutlookMessage[] = []
    let newDeltaLink: string | null = null

    if (cursor) {
      // Delta sync
      const deltaResult = await listOutlookMessagesDelta(connection, { deltaLink: cursor })

      if (deltaResult.messages.length === 0 && !deltaResult.deltaLink && !deltaResult.nextLink) {
        // 410 Gone fallback — do full sync
        const fullResult = await doFullSync(connection)
        allMessages.push(...fullResult.messages)
        newDeltaLink = fullResult.deltaLink
      } else {
        allMessages.push(...deltaResult.messages)

        // Paginate if needed
        let nextLink = deltaResult.nextLink
        while (nextLink && allMessages.length < 200) {
          const page = await listOutlookMessagesDelta(connection, { deltaLink: nextLink })
          allMessages.push(...page.messages)
          nextLink = page.nextLink
          if (page.deltaLink) newDeltaLink = page.deltaLink
        }

        if (!newDeltaLink && deltaResult.deltaLink) {
          newDeltaLink = deltaResult.deltaLink
        }
      }
    } else {
      // Full sync
      const fullResult = await doFullSync(connection)
      allMessages.push(...fullResult.messages)
      newDeltaLink = fullResult.deltaLink
    }

    if (allMessages.length === 0) {
      // Update cursor even if no messages
      if (newDeltaLink) {
        await supabase
          .from('calendar_integrations')
          .update({ inbox_sync_cursor: newDeltaLink, last_inbox_sync_at: new Date().toISOString() })
          .eq('id', connectionId)
      }
      result.status = 'success'
      result.durationMs = Date.now() - startMs
      return result
    }

    // 3. Normalize
    const normalized = allMessages.map(normalizeOutlookMessage)

    // 4. Upsert
    const upsertResult = await upsertInboxMessages(supabase, userId, 'microsoft', normalized)
    result.messagesInserted = upsertResult.inserted
    result.messagesUpdated = upsertResult.updated
    result.messagesUnchanged = upsertResult.unchanged

    // 5. Update cursor
    await supabase
      .from('calendar_integrations')
      .update({
        inbox_sync_cursor: newDeltaLink ?? cursor,
        last_inbox_sync_at: new Date().toISOString(),
      })
      .eq('id', connectionId)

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

async function doFullSync(
  connection: MicrosoftConnection
): Promise<{ messages: OutlookMessage[]; deltaLink: string | null }> {
  const messages: OutlookMessage[] = []
  let deltaLink: string | null = null

  let nextLink: string | undefined

  do {
    const listResult = await listOutlookMessages(connection, {
      top: 100,
      skipToken: nextLink,
    })

    messages.push(...listResult.messages)
    nextLink = listResult.nextLink ?? undefined
    if (listResult.deltaLink) deltaLink = listResult.deltaLink
  } while (nextLink && messages.length < 200)

  return { messages, deltaLink }
}

async function upsertInboxMessages(
  supabase: SupabaseClient,
  userId: string,
  provider: string,
  messages: NormalizedInboxMessage[]
): Promise<{ inserted: number; updated: number; unchanged: number }> {
  if (messages.length === 0) return { inserted: 0, updated: 0, unchanged: 0 }

  let inserted = 0, updated = 0, unchanged = 0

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

  for (const msg of messages) {
    const existingHash = existingMap.get(msg.messageId)
    if (existingHash === undefined) inserted++
    else if (existingHash !== msg.contentHash) updated++
    else unchanged++
  }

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
