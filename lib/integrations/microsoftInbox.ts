import { createHash } from 'crypto'
import type { MicrosoftConnection } from './types'

// ── Types ────────────────────────────────────────────────────────────────────

export type OutlookMessage = {
  id: string
  conversationId: string
  subject: string | null
  bodyPreview: string
  body: { contentType: string; content: string }
  from: { emailAddress: { name: string; address: string } }
  toRecipients: { emailAddress: { name: string; address: string } }[]
  ccRecipients: { emailAddress: { name: string; address: string } }[]
  receivedDateTime: string
  isRead: boolean
  importance: 'low' | 'normal' | 'high'
  hasAttachments: boolean
  flag: { flagStatus: string }
  categories: string[]
}

export type NormalizedInboxMessage = {
  messageId: string
  threadId: string
  fromEmail: string
  fromName: string | null
  toEmails: string[]
  ccEmails: string[]
  subject: string | null
  snippet: string
  bodyPreview: string | null
  receivedAt: string
  isRead: boolean
  isStarred: boolean
  labels: string[]
  hasAttachments: boolean
  importance: 'low' | 'normal' | 'high'
  contentHash: string
}

export type OutlookListResult = {
  messages: OutlookMessage[]
  nextLink: string | null
  deltaLink: string | null
}

// ── Constants ────────────────────────────────────────────────────────────────

const GRAPH = 'https://graph.microsoft.com/v1.0'

const SELECT_FIELDS = [
  'id',
  'conversationId',
  'subject',
  'bodyPreview',
  'body',
  'from',
  'toRecipients',
  'ccRecipients',
  'receivedDateTime',
  'isRead',
  'importance',
  'hasAttachments',
  'flag',
  'categories',
].join(',')

// ── Helpers ──────────────────────────────────────────────────────────────────

function graphHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  }
}

async function graphFetch(
  accessToken: string,
  url: string,
  options?: RequestInit
): Promise<Response> {
  const fullUrl = url.startsWith('https://') ? url : `${GRAPH}${url}`
  const res = await fetch(fullUrl, {
    ...options,
    headers: {
      ...graphHeaders(accessToken),
      ...(options?.headers ?? {}),
    },
  })
  if (res.status === 401) throw new Error('MICROSOFT_AUTH_EXPIRED')
  return res
}

function buildMessageContentHash(msg: OutlookMessage): string {
  const payload = JSON.stringify({
    messageId: msg.id,
    subject: msg.subject,
    from: msg.from?.emailAddress?.address ?? '',
    receivedDateTime: msg.receivedDateTime,
  })
  return createHash('md5').update(payload).digest('hex')
}

// ── listOutlookMessages ──────────────────────────────────────────────────────

export async function listOutlookMessages(
  connection: MicrosoftConnection,
  opts: { top?: number; skipToken?: string; filter?: string } = {}
): Promise<OutlookListResult> {
  const top = opts.top ?? 25
  const params = new URLSearchParams({
    $top: String(top),
    $orderby: 'receivedDateTime desc',
    $select: SELECT_FIELDS,
  })

  if (opts.filter) {
    params.set('$filter', opts.filter)
  }

  let url: string
  if (opts.skipToken) {
    // skipToken is a full URL (from @odata.nextLink)
    url = opts.skipToken
  } else {
    url = `/me/messages?${params.toString()}`
  }

  const res = await graphFetch(connection.accessToken, url)
  if (!res.ok) throw new Error(`MICROSOFT_API_ERROR:${res.status}`)

  const data = (await res.json()) as {
    value?: OutlookMessage[]
    '@odata.nextLink'?: string
    '@odata.deltaLink'?: string
  }

  return {
    messages: data.value ?? [],
    nextLink: data['@odata.nextLink'] ?? null,
    deltaLink: data['@odata.deltaLink'] ?? null,
  }
}

// ── listOutlookMessagesDelta ─────────────────────────────────────────────────

export async function listOutlookMessagesDelta(
  connection: MicrosoftConnection,
  opts: { deltaLink?: string; top?: number } = {}
): Promise<OutlookListResult> {
  const top = opts.top ?? 25

  let url: string
  if (opts.deltaLink) {
    // deltaLink is a full URL from a previous delta response
    url = opts.deltaLink
  } else {
    const params = new URLSearchParams({
      $top: String(top),
      $select: SELECT_FIELDS,
    })
    url = `/me/messages/delta?${params.toString()}`
  }

  const res = await graphFetch(connection.accessToken, url)

  // 410 Gone → delta token expired, caller should do full sync
  if (res.status === 410) {
    return { messages: [], nextLink: null, deltaLink: null }
  }

  if (!res.ok) throw new Error(`MICROSOFT_API_ERROR:${res.status}`)

  const data = (await res.json()) as {
    value?: OutlookMessage[]
    '@odata.nextLink'?: string
    '@odata.deltaLink'?: string
  }

  return {
    messages: data.value ?? [],
    nextLink: data['@odata.nextLink'] ?? null,
    deltaLink: data['@odata.deltaLink'] ?? null,
  }
}

// ── normalizeOutlookMessage ──────────────────────────────────────────────────

export function normalizeOutlookMessage(msg: OutlookMessage): NormalizedInboxMessage {
  return {
    messageId: msg.id,
    threadId: msg.conversationId,
    fromEmail: msg.from?.emailAddress?.address ?? '',
    fromName: msg.from?.emailAddress?.name || null,
    toEmails: (msg.toRecipients ?? []).map((r) => r.emailAddress.address),
    ccEmails: (msg.ccRecipients ?? []).map((r) => r.emailAddress.address),
    subject: msg.subject,
    snippet: msg.bodyPreview ?? '',
    bodyPreview: msg.body?.content ?? null,
    receivedAt: msg.receivedDateTime,
    isRead: msg.isRead ?? false,
    isStarred: msg.flag?.flagStatus === 'flagged',
    labels: msg.categories ?? [],
    hasAttachments: msg.hasAttachments ?? false,
    importance: msg.importance ?? 'normal',
    contentHash: buildMessageContentHash(msg),
  }
}

// ── getOutlookMessage ────────────────────────────────────────────────────────

export async function getOutlookMessage(
  connection: MicrosoftConnection,
  messageId: string
): Promise<OutlookMessage> {
  const res = await graphFetch(
    connection.accessToken,
    `/me/messages/${encodeURIComponent(messageId)}`
  )

  if (!res.ok) throw new Error(`MICROSOFT_API_ERROR:${res.status}`)

  return (await res.json()) as OutlookMessage
}
