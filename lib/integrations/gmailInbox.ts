import { createHash } from 'crypto'
import type { GoogleConnection } from './google'
import { ensureFreshToken } from './google'

export { ensureFreshToken }

// ── Types ──────────────────────────────────────────────────────────────────

export type GmailMessageHeader = { name: string; value: string }

export type GmailMessagePart = {
  mimeType: string
  body?: { data?: string }
  parts?: GmailMessagePart[]
}

export type GmailRawMessage = {
  id: string
  threadId: string
  labelIds: string[]
  snippet: string
  payload: {
    headers: GmailMessageHeader[]
    mimeType: string
    body?: { data?: string }
    parts?: GmailMessagePart[]
  }
  internalDate: string
  sizeEstimate: number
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
  receivedAt: string // ISO
  isRead: boolean
  isStarred: boolean
  labels: string[]
  hasAttachments: boolean
  importance: 'low' | 'normal' | 'high'
  contentHash: string
}

export type GmailListResult = {
  messages: { id: string; threadId: string }[]
  nextPageToken: string | null
  resultSizeEstimate: number
}

export type GmailHistoryResult = {
  history: { id: string; messagesAdded?: { message: { id: string } }[] }[]
  nextPageToken: string | null
  historyId: string
}

export type GmailRawThread = {
  id: string
  messages?: Array<{ id: string; threadId: string; labelIds?: string[] }>
}

// ── Constants ──────────────────────────────────────────────────────────────

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me'
const BATCH_SIZE = 12
const MAX_RETRIES = 5
const BASE_RETRY_DELAY_MS = 500

// ── Internal helpers ───────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null
  const asNumber = Number(value)
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return asNumber * 1000
  }
  const asDate = Date.parse(value)
  if (Number.isNaN(asDate)) return null
  const delta = asDate - Date.now()
  return delta > 0 ? delta : null
}

function shouldRetryStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
}

function computeBackoffMs(attempt: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null) return Math.min(Math.max(retryAfterMs, 250), 12000)
  const jitter = Math.floor(Math.random() * 200)
  return Math.min(BASE_RETRY_DELAY_MS * (2 ** attempt) + jitter, 12000)
}

async function gmailFetch<T>(url: string, accessToken: string): Promise<T> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (res.status === 401) {
      throw new Error('GOOGLE_AUTH_EXPIRED')
    }

    if (!res.ok) {
      if (attempt < MAX_RETRIES && shouldRetryStatus(res.status)) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'))
        await sleep(computeBackoffMs(attempt, retryAfterMs))
        continue
      }
      throw new Error(`GMAIL_API_ERROR:${res.status}`)
    }

    return res.json() as Promise<T>
  }

  throw new Error('GMAIL_API_ERROR:RETRY_EXHAUSTED')
}

async function gmailRequest(
  url: string,
  accessToken: string,
  init: RequestInit
): Promise<Response> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    })

    if (res.status === 401) {
      throw new Error('GOOGLE_AUTH_EXPIRED')
    }

    if (res.status === 403) {
      throw new Error('GOOGLE_MAIL_SCOPE_MISSING')
    }

    if (!res.ok) {
      if (attempt < MAX_RETRIES && shouldRetryStatus(res.status)) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'))
        await sleep(computeBackoffMs(attempt, retryAfterMs))
        continue
      }
      throw new Error(`GMAIL_API_ERROR:${res.status}`)
    }

    return res
  }

  throw new Error('GMAIL_API_ERROR:RETRY_EXHAUSTED')
}

function decodeBase64Url(data: string): string {
  return Buffer.from(
    data.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  ).toString('utf-8')
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

function getHeader(headers: GmailMessageHeader[], name: string): string | null {
  const header = headers.find(
    (h) => h.name.toLowerCase() === name.toLowerCase()
  )
  return header?.value ?? null
}

function parseAddressList(raw: string | null): string[] {
  if (!raw) return []
  // Split on commas that are not inside quotes
  const addresses: string[] = []
  const parts = raw.split(',')
  for (const part of parts) {
    const parsed = parseEmailAddress(part.trim())
    if (parsed.email) {
      addresses.push(parsed.email)
    }
  }
  return addresses
}

// ── Exported functions ─────────────────────────────────────────────────────

/**
 * Parse an email address string like "John Doe <john@example.com>" or
 * plain "john@example.com".
 */
export function parseEmailAddress(raw: string): { email: string; name: string | null } {
  const trimmed = raw.trim()

  // Match "Display Name <email@domain>" pattern
  const bracketMatch = trimmed.match(/^(.+?)\s*<([^>]+)>$/)
  if (bracketMatch) {
    const name = bracketMatch[1].replace(/^["']|["']$/g, '').trim()
    return { email: bracketMatch[2].trim().toLowerCase(), name: name || null }
  }

  // Plain email address
  const emailMatch = trimmed.match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
  if (emailMatch) {
    return { email: trimmed.toLowerCase(), name: null }
  }

  // Fallback: try to extract something that looks like an email
  const fallbackMatch = trimmed.match(/([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)/)
  if (fallbackMatch) {
    return { email: fallbackMatch[1].toLowerCase(), name: null }
  }

  return { email: trimmed.toLowerCase(), name: null }
}

/**
 * Walk the MIME parts tree recursively, looking for text/plain first,
 * falling back to text/html with tag stripping.
 */
export function extractTextBody(
  payload: GmailRawMessage['payload']
): string | null {
  // Direct body on the payload (single-part message)
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data)
  }

  if (!payload.parts || payload.parts.length === 0) {
    // Single-part HTML fallback
    if (payload.mimeType === 'text/html' && payload.body?.data) {
      return stripHtmlTags(decodeBase64Url(payload.body.data))
    }
    return null
  }

  // Recursive search: prefer text/plain
  const plainText = findPartByMimeType(payload.parts, 'text/plain')
  if (plainText) return plainText

  // Fallback to text/html
  const htmlText = findPartByMimeType(payload.parts, 'text/html')
  if (htmlText) return stripHtmlTags(htmlText)

  return null
}

function findPartByMimeType(
  parts: GmailMessagePart[],
  mimeType: string
): string | null {
  for (const part of parts) {
    if (part.mimeType === mimeType && part.body?.data) {
      return decodeBase64Url(part.body.data)
    }
    if (part.parts) {
      const found = findPartByMimeType(part.parts, mimeType)
      if (found) return found
    }
  }
  return null
}

function hasAttachmentParts(parts: GmailMessagePart[] | undefined): boolean {
  if (!parts) return false
  for (const part of parts) {
    // Parts with a filename or non-inline disposition are attachments
    if (
      part.mimeType !== 'text/plain' &&
      part.mimeType !== 'text/html' &&
      part.mimeType !== 'multipart/alternative' &&
      part.mimeType !== 'multipart/mixed' &&
      part.mimeType !== 'multipart/related' &&
      part.body?.data !== undefined
    ) {
      return true
    }
    if (part.parts && hasAttachmentParts(part.parts)) {
      return true
    }
  }
  return false
}

/**
 * Normalize a raw Gmail message into a standard inbox message shape.
 */
export function normalizeGmailMessage(raw: GmailRawMessage): NormalizedInboxMessage {
  const headers = raw.payload.headers

  // Parse From
  const fromRaw = getHeader(headers, 'From') ?? ''
  const { email: fromEmail, name: fromName } = parseEmailAddress(fromRaw)

  // Parse To / Cc
  const toEmails = parseAddressList(getHeader(headers, 'To'))
  const ccEmails = parseAddressList(getHeader(headers, 'Cc'))

  // Subject
  const subject = getHeader(headers, 'Subject')

  // Body preview (first 500 chars)
  const fullBody = extractTextBody(raw.payload)
  const bodyPreview = fullBody
    ? fullBody.length > 500
      ? fullBody.slice(0, 500)
      : fullBody
    : null

  // Received timestamp
  const receivedAt = new Date(parseInt(raw.internalDate, 10)).toISOString()

  // Flags from labels
  const labels = raw.labelIds ?? []
  const isRead = !labels.includes('UNREAD')
  const isStarred = labels.includes('STARRED')

  // Attachments: check both label and MIME parts
  const hasAttachments =
    labels.includes('ATTACHMENT') || hasAttachmentParts(raw.payload.parts)

  // Importance from headers
  const importanceHeader = getHeader(headers, 'Importance')?.toLowerCase()
  const priorityHeader = getHeader(headers, 'X-Priority')
  let importance: 'low' | 'normal' | 'high' = 'normal'
  if (importanceHeader === 'high' || priorityHeader === '1' || priorityHeader === '2') {
    importance = 'high'
  } else if (importanceHeader === 'low' || priorityHeader === '4' || priorityHeader === '5') {
    importance = 'low'
  }

  // Content hash: MD5 of {messageId, subject, from, internalDate}
  const hashPayload = JSON.stringify({
    messageId: raw.id,
    subject: subject ?? '',
    from: fromEmail,
    internalDate: raw.internalDate,
  })
  const contentHash = createHash('md5').update(hashPayload).digest('hex')

  return {
    messageId: raw.id,
    threadId: raw.threadId,
    fromEmail,
    fromName,
    toEmails,
    ccEmails,
    subject,
    snippet: raw.snippet,
    bodyPreview,
    receivedAt,
    isRead,
    isStarred,
    labels,
    hasAttachments,
    importance,
    contentHash,
  }
}

/**
 * List Gmail messages (metadata only — id + threadId).
 *
 * GET https://gmail.googleapis.com/gmail/v1/users/me/messages
 */
export async function listGmailMessages(
  connection: GoogleConnection,
  opts: { maxResults?: number; pageToken?: string; query?: string } = {}
): Promise<GmailListResult> {
  const params = new URLSearchParams()

  if (opts.maxResults) {
    params.set('maxResults', String(opts.maxResults))
  }
  if (opts.pageToken) {
    params.set('pageToken', opts.pageToken)
  }
  if (opts.query) {
    params.set('q', opts.query)
  }

  const url = `${GMAIL_API_BASE}/messages?${params.toString()}`

  const data = await gmailFetch<{
    messages?: { id: string; threadId: string }[]
    nextPageToken?: string
    resultSizeEstimate?: number
  }>(url, connection.accessToken)

  return {
    messages: data.messages ?? [],
    nextPageToken: data.nextPageToken ?? null,
    resultSizeEstimate: data.resultSizeEstimate ?? 0,
  }
}

/**
 * List Gmail history (incremental changes since a known historyId).
 *
 * GET https://gmail.googleapis.com/gmail/v1/users/me/history
 */
export async function listGmailHistory(
  connection: GoogleConnection,
  opts: { startHistoryId: string; pageToken?: string }
): Promise<GmailHistoryResult> {
  const params = new URLSearchParams({
    startHistoryId: opts.startHistoryId,
    historyTypes: 'messageAdded',
  })

  if (opts.pageToken) {
    params.set('pageToken', opts.pageToken)
  }

  const url = `${GMAIL_API_BASE}/history?${params.toString()}`

  const data = await gmailFetch<{
    history?: { id: string; messagesAdded?: { message: { id: string } }[] }[]
    nextPageToken?: string
    historyId?: string
  }>(url, connection.accessToken)

  return {
    history: data.history ?? [],
    nextPageToken: data.nextPageToken ?? null,
    historyId: data.historyId ?? opts.startHistoryId,
  }
}

/**
 * Fetch a single Gmail message with full payload.
 *
 * GET https://gmail.googleapis.com/gmail/v1/users/me/messages/{id}?format=full
 */
export async function getGmailMessage(
  connection: GoogleConnection,
  messageId: string
): Promise<GmailRawMessage> {
  const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}?format=full`
  return gmailFetch<GmailRawMessage>(url, connection.accessToken)
}

/**
 * Fetch a Gmail thread with message labels for post-action verification.
 *
 * GET https://gmail.googleapis.com/gmail/v1/users/me/threads/{id}?format=metadata
 */
export async function getGmailThread(
  connection: GoogleConnection,
  threadId: string
): Promise<GmailRawThread> {
  const url = `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}?format=metadata`
  return gmailFetch<GmailRawThread>(url, connection.accessToken)
}

/**
 * Fetch multiple Gmail messages, batching sequentially in groups of 50
 * to stay within rate limits.
 */
export async function batchGetGmailMessages(
  connection: GoogleConnection,
  ids: string[]
): Promise<GmailRawMessage[]> {
  const results: GmailRawMessage[] = []

  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE)
    for (const id of batch) {
      try {
        const msg = await getGmailMessage(connection, id)
        results.push(msg)
      } catch (err) {
        // Skip hard failures for single messages so one 429 burst does not fail entire cleanup.
        console.warn(`[gmail] get message failed for ${id}: ${err instanceof Error ? err.message : 'unknown'}`)
      }
    }
    // Light pacing between batches to avoid burst throttling.
    if (i + BATCH_SIZE < ids.length) {
      await sleep(120)
    }
  }

  return results
}

export async function modifyGmailMessage(
  connection: GoogleConnection,
  messageId: string,
  options: { addLabelIds?: string[]; removeLabelIds?: string[] }
): Promise<void> {
  const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/modify`
  const addLabelIds = (options.addLabelIds ?? []).filter(Boolean)
  const removeLabelIds = (options.removeLabelIds ?? []).filter(Boolean)
  await gmailRequest(url, connection.accessToken, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  })
}

export async function modifyGmailThread(
  connection: GoogleConnection,
  threadId: string,
  options: { addLabelIds?: string[]; removeLabelIds?: string[] }
): Promise<void> {
  const url = `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}/modify`
  const addLabelIds = (options.addLabelIds ?? []).filter(Boolean)
  const removeLabelIds = (options.removeLabelIds ?? []).filter(Boolean)
  await gmailRequest(url, connection.accessToken, {
    method: 'POST',
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
  })
}

export async function trashGmailMessage(
  connection: GoogleConnection,
  messageId: string
): Promise<void> {
  const url = `${GMAIL_API_BASE}/messages/${encodeURIComponent(messageId)}/trash`
  await gmailRequest(url, connection.accessToken, {
    method: 'POST',
    body: '{}',
  })
}

export async function trashGmailThread(
  connection: GoogleConnection,
  threadId: string
): Promise<void> {
  const url = `${GMAIL_API_BASE}/threads/${encodeURIComponent(threadId)}/trash`
  await gmailRequest(url, connection.accessToken, {
    method: 'POST',
    body: '{}',
  })
}
