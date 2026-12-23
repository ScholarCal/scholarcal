import { assertAiAllowed } from '@/lib/privacy/aiConsent'
import {
  buildChatCompletionModelParams,
  DEFAULT_CHAT_MODEL,
  readOpenAIErrorDiagnostic,
} from '@/lib/llm'
import type { SupabaseClient } from '@supabase/supabase-js'
import { executeSendEmail } from '@/lib/workflows/executors'
import {
  buildClassifierPrompt,
  classifyTier1,
  parseTier2Response,
  type ClassifierContext,
  type EmailForClassification,
} from '@/lib/inbox/classifier'
import {
  buildReplyPrompt,
  parseReplyResponse,
  type OriginalMessage,
  type UserContext,
} from '@/lib/inbox/replyDrafter'
import { getGoogleConnection, ensureFreshToken } from '@/lib/integrations/google'
import { normalizeGmailMessage } from '@/lib/integrations/gmailInbox'
import { RestGmailMailbox, type GmailMailbox } from '@/lib/integrations/gmailMailbox'
import { resolveGoogleAgentAccess } from '@/lib/integrations/googleMcp/access'
import { currentAgentFeature, runAsAgent } from '@/lib/integrations/googleMcp/origin'
import { hasGmailModifyScope, hasGmailReadScope, hasGmailScope } from '@/lib/integrations/scopeCheck'
import { canUserIdUseGmailInbox, INBOX_CONTRACTS, InboxBetaError } from '@/lib/integrations/inboxAccess'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export class ScopeMissingError extends Error {
  upgradeUrl: string
  constructor(message: string, upgradeUrl: string) {
    super(message)
    this.name = 'ScopeMissingError'
    this.upgradeUrl = upgradeUrl
  }
}

const DIRECT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

type InboxReadPayload = {
  limit?: number
  is_read?: boolean
  category?: string
  min_priority?: number
}

type InboxClassifyPayload = {
  message_id: string
}

type InboxCleanPayload = {
  max_items?: number
  allowed_actions?: Array<'archive' | 'label' | 'mark_read'>
  provider?: 'google' | 'microsoft'
}

type InboxArchivePayload = {
  message_ids?: string[]
  category?: string
  max_items?: number
  mark_read?: boolean
}

type InboxDeletePayload = {
  message_ids?: string[]
  category?: string
  max_items?: number
  hard_delete?: boolean
}

type GmailReadPayload = {
  max_items?: number
  query?: string
}

type GmailCleanPayload = {
  provider?: 'google'
  message_ids?: string[]
  gmail_message_ids?: string[]
  query?: string
  max_items?: number
  allowed_actions?: Array<'archive' | 'mark_read' | 'trash' | 'delete'>
  cleanup_mode?: 'safe' | 'deep'
}

type GmailSendPayload = {
  to?: string[]
  cc?: string[]
  bcc?: string[]
  subject?: string
  body?: string
}

type EmailDraftPayload = {
  to?: string[]
  subject?: string
  intent?: string
  tone?: 'formal' | 'casual' | 'brief'
  instructions?: string
}

type EmailReplyPayload = {
  message_id?: string
  message_ids?: string[]
  category?: string
  unread_only?: boolean
  limit?: number
  provider?: 'google' | 'microsoft'
  instructions?: string
  send?: boolean
}

type TaskCreatePayload = {
  title?: string
  notes?: string
  due_at?: string
  priority?: 'low' | 'medium' | 'high'
  status?: 'inbox' | 'ready' | 'scheduled' | 'in_progress' | 'completed' | 'canceled'
  from_message_ids?: string[]
  from_category?: string
  max_items?: number
}

type TaskSchedulePayload = {
  task_id?: string
  task_ids?: string[]
  task_title?: string
  start_time?: string
  end_time?: string
  tentative?: boolean
  block_duration_minutes?: number
  by_query?: {
    status?: 'inbox' | 'ready' | 'scheduled' | 'in_progress'
    priority?: 'low' | 'medium' | 'high'
    limit?: number
  }
}

type ProductTier = 'free' | 'pro' | 'max' | 'team_pro' | 'team_max' | 'dev'

type TierLimits = {
  gmailCleanMaxItems: number
  gmailCleanMaxMutations: number
  gmailSendEnabled: boolean
  gmailSendDailyCap: number
  llmBatchSize: number
  llmBatchMaxItems: number
}

const TIER_LIMITS: Record<ProductTier, TierLimits> = {
  free: { gmailCleanMaxItems: 120, gmailCleanMaxMutations: 100, gmailSendEnabled: false, gmailSendDailyCap: 0, llmBatchSize: 25, llmBatchMaxItems: 80 },
  pro: { gmailCleanMaxItems: 400, gmailCleanMaxMutations: 300, gmailSendEnabled: true, gmailSendDailyCap: 50, llmBatchSize: 40, llmBatchMaxItems: 180 },
  max: { gmailCleanMaxItems: 1200, gmailCleanMaxMutations: 900, gmailSendEnabled: true, gmailSendDailyCap: 250, llmBatchSize: 60, llmBatchMaxItems: 400 },
  team_pro: { gmailCleanMaxItems: 600, gmailCleanMaxMutations: 450, gmailSendEnabled: true, gmailSendDailyCap: 90, llmBatchSize: 45, llmBatchMaxItems: 220 },
  team_max: { gmailCleanMaxItems: 1500, gmailCleanMaxMutations: 1200, gmailSendEnabled: true, gmailSendDailyCap: 400, llmBatchSize: 80, llmBatchMaxItems: 600 },
  dev: { gmailCleanMaxItems: 5000, gmailCleanMaxMutations: 4000, gmailSendEnabled: true, gmailSendDailyCap: 5000, llmBatchSize: 120, llmBatchMaxItems: 2000 },
}

async function callOpenAiJson(userId: string, prompt: string): Promise<Record<string, unknown>> {
  await assertAiAllowed(userId)
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY missing')

  let res: Response
  try {
    res = await fetch(`${DIRECT_OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        ...buildChatCompletionModelParams({
          model: DEFAULT_CHAT_MODEL,
          temperature: 0.2,
          reasoning_effort: 'low', // booking/negotiation contracts need correct JSON extraction
          json: true,
        }),
        messages: [
          { role: 'system', content: 'Return valid JSON only.' },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(75_000),
    })
  } catch (error) {
    const timedOut = error instanceof Error
      && (error.name === 'TimeoutError' || error.name === 'AbortError')
    console.error('[automations.openai] Chat completion transport failed', {
      category: timedOut ? 'upstream_timeout' : 'upstream_transport_failed',
      model: DEFAULT_CHAT_MODEL,
    })
    throw new Error(timedOut ? 'OpenAI request timed out' : 'OpenAI service unavailable')
  }

  if (!res.ok) {
    const diagnostic = await readOpenAIErrorDiagnostic(res)
    console.error('[automations.openai] Chat completion API returned non-2xx', {
      status: res.status,
      model: DEFAULT_CHAT_MODEL,
      requestId: diagnostic.requestId,
      upstreamType: diagnostic.type,
      upstreamCode: diagnostic.code,
      upstreamParam: diagnostic.param,
    })
    throw new Error(`OpenAI request failed (${res.status})`)
  }

  const data = await res.json() as {
    choices?: Array<{ message?: { content?: string } }>
  }

  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('OpenAI returned empty content')

  try {
    return JSON.parse(content)
  } catch {
    const parsedFromBlock = content.match(/\{[\s\S]*\}/)
    if (!parsedFromBlock) throw new Error('OpenAI did not return valid JSON')
    return JSON.parse(parsedFromBlock[0])
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function getTodayCompletedContractCount(
  supabase: SupabaseClient,
  userId: string,
  contract: string,
): Promise<number> {
  const start = new Date()
  start.setHours(0, 0, 0, 0)

  const { count } = await supabase
    .from('automation_run_steps')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('contract_type', contract)
    .eq('status', 'completed')
    .or('result->>held.is.null,result->>held.neq.true')
    .gte('created_at', start.toISOString())

  return count ?? 0
}

async function callOpenAiBatchClassify(
  userId: string,
  batch: Array<{ id: string; threadId: string; email: EmailForClassification }>,
  context: ClassifierContext,
): Promise<Map<string, ReturnType<typeof parseTier2Response>>> {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new Error('OPENAI_API_KEY missing')

  const known = Array.from(context.knownContactEmails).slice(0, 200)
  const frequent = Array.from(context.frequentSenderEmails).slice(0, 200)
  const prompt = `Classify ambiguous emails. Return JSON ONLY with shape {"decisions":[{"id":"...","category":"scheduling|action_required|informational|marketing|social|updates|forums|other","priorityScore":0-1,"suggestedAction":"reply|archive|schedule|review|none","reasoning":"..."}]}.\nKnown contacts: ${known.join(', ')}\nFrequent senders: ${frequent.join(', ')}\nItems:\n${JSON.stringify(batch.map((item) => ({
    id: item.id,
    thread_id: item.threadId,
    from_email: item.email.fromEmail,
    from_name: item.email.fromName,
    subject: item.email.subject,
    snippet: item.email.snippet,
    labels: item.email.labels,
    has_attachments: item.email.hasAttachments,
    importance: item.email.importance,
  })))}
`

  const llm = await callOpenAiJson(userId, prompt)
  const map = new Map<string, ReturnType<typeof parseTier2Response>>()
  const decisions = Array.isArray((llm as { decisions?: unknown[] }).decisions)
    ? ((llm as { decisions: Array<Record<string, unknown>> }).decisions)
    : []

  for (const row of decisions) {
    const id = typeof row.id === 'string' ? row.id : null
    if (!id) continue
    const parsed = parseTier2Response(JSON.stringify(row))
    if (parsed) map.set(id, parsed)
  }

  return map
}

async function loadGoogleScopes(supabase: SupabaseClient, userId: string) {
  const { data: row, error } = await supabase
    .from('calendar_integrations')
    .select('scopes')
    .eq('user_id', userId)
    .eq('provider', 'google')
    .eq('status', 'active')
    .maybeSingle()

  if (error) throw new Error(error.message)
  return (row?.scopes ?? null) as string[] | null
}

async function requireGoogleConnection(
  supabase: SupabaseClient,
  userId: string,
  scope: 'read' | 'modify' | 'send',
) {
  const connection = await getGoogleConnection(supabase as never, userId)
  if (!connection) throw new Error('Google account is not connected')

  const scopes = await loadGoogleScopes(supabase, userId)
  if (scope === 'send' && !hasGmailScope(scopes)) {
    throw new ScopeMissingError('Gmail send scope missing. Reconnect Google with mail permission.', '/api/integrations/google/connect?scope=mail')
  }
  if (scope === 'read' && !hasGmailReadScope(scopes) && !hasGmailModifyScope(scopes)) {
    throw new ScopeMissingError('Gmail read scope missing. Reconnect Google with inbox permission.', '/api/integrations/google/connect?scope=inbox')
  }
  if (scope === 'modify' && !hasGmailModifyScope(scopes)) {
    throw new ScopeMissingError('Gmail modify scope missing. Reconnect Google with inbox permission.', '/api/integrations/google/connect?scope=inbox')
  }

  return ensureFreshToken(supabase as never, connection)
}

/**
 * The mailbox an automation reads and tidies with (SEC-015). Automations act
 * on a model's decisions, so once agent access is on they use Google's Gmail
 * MCP server under the agent grant; otherwise the REST client, as before.
 */
async function requireGmailMailbox(
  supabase: SupabaseClient,
  userId: string,
  scope: 'read' | 'modify',
): Promise<GmailMailbox> {
  const access = await resolveGoogleAgentAccess(userId)
  if (access.via === 'mcp') {
    const agentScopes = access.scopes
    const reconnect = '/api/integrations/google/agent/connect'
    if (scope === 'read' && !hasGmailReadScope(agentScopes) && !hasGmailModifyScope(agentScopes)) {
      throw new ScopeMissingError('Gmail read permission missing for Ask ScholarCal. Reconnect Google for Ask ScholarCal.', reconnect)
    }
    if (scope === 'modify' && !hasGmailModifyScope(agentScopes)) {
      throw new ScopeMissingError('Gmail modify permission missing for Ask ScholarCal. Reconnect Google for Ask ScholarCal.', reconnect)
    }
    return access.gmail
  }
  return new RestGmailMailbox(await requireGoogleConnection(supabase, userId, scope))
}

async function executeInboxRead(supabase: SupabaseClient, userId: string, payload: InboxReadPayload) {
  const limit = Math.min(Math.max(payload.limit ?? 25, 1), 200)

  let query = supabase
    .from('inbox_messages')
    .select('*')
    .eq('user_id', userId)
    .order('received_at', { ascending: false })
    .limit(limit)

  if (payload.is_read !== undefined) query = query.eq('is_read', payload.is_read)
  if (payload.category) query = query.eq('category', payload.category)
  if (payload.min_priority !== undefined) query = query.gte('priority_score', payload.min_priority)

  const { data, error } = await query
  if (error) throw new Error(error.message)

  return {
    count: data?.length ?? 0,
    messages: (data ?? []).map((m) => ({
      id: m.id,
      provider: m.provider,
      from_email: m.from_email,
      from_name: m.from_name,
      subject: m.subject,
      snippet: m.snippet,
      category: m.category,
      is_read: m.is_read,
      priority_score: m.priority_score,
      received_at: m.received_at,
    })),
  }
}

async function executeInboxClassify(supabase: SupabaseClient, userId: string, payload: InboxClassifyPayload) {
  const { data: message, error } = await supabase
    .from('inbox_messages')
    .select('*')
    .eq('id', payload.message_id)
    .eq('user_id', userId)
    .single()

  if (error || !message) throw new Error('Message not found')

  const email: EmailForClassification = {
    fromEmail: message.from_email,
    fromName: message.from_name,
    subject: message.subject,
    snippet: message.snippet ?? '',
    labels: (message.labels ?? []) as string[],
    hasAttachments: Boolean(message.has_attachments),
    importance: (message.importance ?? 'normal') as 'low' | 'normal' | 'high',
  }

  const context: ClassifierContext = {
    knownContactEmails: new Set<string>(),
    frequentSenderEmails: new Set<string>(),
  }

  let result = classifyTier1(email, context)
  if (!result) {
    const prompt = buildClassifierPrompt(email, context)
    const llm = await callOpenAiJson(userId, prompt)
    result = parseTier2Response(JSON.stringify(llm))
  }

  if (!result) {
    result = {
      category: 'other',
      priorityScore: 0.3,
      suggestedAction: 'review',
      reasoning: 'Fallback classification',
      tier: 2,
    }
  }

  const { error: updateError } = await supabase
    .from('inbox_messages')
    .update({
      category: result.category,
      priority_score: result.priorityScore,
      triaged_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', message.id)
    .eq('user_id', userId)

  if (updateError) throw new Error(updateError.message)

  return {
    message_id: message.id,
    classification: result,
  }
}

async function executeInboxClean(supabase: SupabaseClient, userId: string, payload: InboxCleanPayload) {
  const limit = Math.min(Math.max(payload.max_items ?? 50, 1), 200)
  const allowed = new Set(payload.allowed_actions ?? ['archive', 'mark_read'])

  let query = supabase
    .from('inbox_messages')
    .select('id, labels, is_read')
    .eq('user_id', userId)
    .order('received_at', { ascending: false })
    .limit(limit)

  if (payload.provider) {
    query = query.eq('provider', payload.provider)
  }

  const { data: rows, error } = await query

  if (error) throw new Error(error.message)

  let affected = 0
  for (const row of rows ?? []) {
    const nextLabels = new Set((row.labels ?? []) as string[])
    let changed = false

    if (allowed.has('archive') && !nextLabels.has('archived')) {
      nextLabels.add('archived')
      changed = true
    }

    if (allowed.has('label') && !nextLabels.has('auto_cleaned')) {
      nextLabels.add('auto_cleaned')
      changed = true
    }

    const updates: Record<string, unknown> = {
      labels: Array.from(nextLabels),
      updated_at: new Date().toISOString(),
    }

    if (allowed.has('mark_read') && row.is_read === false) {
      updates.is_read = true
      changed = true
    }

    if (changed) {
      await supabase
        .from('inbox_messages')
        .update(updates)
        .eq('id', row.id)
        .eq('user_id', userId)
      affected += 1
    }
  }

  return { affected }
}

async function executeInboxArchive(supabase: SupabaseClient, userId: string, payload: InboxArchivePayload) {
  const markRead = payload.mark_read ?? true
  const max = Math.min(Math.max(payload.max_items ?? 50, 1), 200)

  let query = supabase
    .from('inbox_messages')
    .select('id, labels, is_read')
    .eq('user_id', userId)
    .order('received_at', { ascending: false })
    .limit(max)

  if (payload.message_ids && payload.message_ids.length > 0) {
    query = query.in('id', payload.message_ids)
  }

  if (payload.category) query = query.eq('category', payload.category)

  const { data: rows, error } = await query
  if (error) throw new Error(error.message)

  let archived = 0
  for (const row of rows ?? []) {
    const labels = new Set((row.labels ?? []) as string[])
    labels.add('archived')
    const patch: Record<string, unknown> = {
      labels: Array.from(labels),
      updated_at: new Date().toISOString(),
    }
    if (markRead) patch.is_read = true

    await supabase
      .from('inbox_messages')
      .update(patch)
      .eq('id', row.id)
      .eq('user_id', userId)

    archived += 1
  }

  return { archived }
}

async function executeInboxDelete(supabase: SupabaseClient, userId: string, payload: InboxDeletePayload) {
  const max = Math.min(Math.max(payload.max_items ?? 25, 1), 200)

  let query = supabase
    .from('inbox_messages')
    .select('id, labels')
    .eq('user_id', userId)
    .order('received_at', { ascending: false })
    .limit(max)

  if (payload.message_ids && payload.message_ids.length > 0) {
    query = query.in('id', payload.message_ids)
  }

  if (payload.category) query = query.eq('category', payload.category)

  const { data: rows, error } = await query
  if (error) throw new Error(error.message)

  if (payload.hard_delete) {
    const ids = (rows ?? []).map((r) => r.id)
    if (ids.length === 0) return { deleted: 0, mode: 'hard' }

    const { error: delError } = await supabase
      .from('inbox_messages')
      .delete()
      .in('id', ids)
      .eq('user_id', userId)

    if (delError) throw new Error(delError.message)
    return { deleted: ids.length, mode: 'hard' }
  }

  let deleted = 0
  for (const row of rows ?? []) {
    const labels = new Set((row.labels ?? []) as string[])
    labels.add('deleted')

    await supabase
      .from('inbox_messages')
      .update({
        labels: Array.from(labels),
        is_stale: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('user_id', userId)

    deleted += 1
  }

  return { deleted, mode: 'soft' }
}

async function executeGmailRead(supabase: SupabaseClient, userId: string, payload: GmailReadPayload) {
  const mailbox = await requireGmailMailbox(supabase, userId, 'read')
  const maxItems = Math.min(Math.max(payload.max_items ?? 25, 1), 50)
  const query = typeof payload.query === 'string' && payload.query.trim().length > 0
    ? payload.query.trim()
    : undefined

  const listed = await mailbox.listMessages({ maxResults: maxItems, query })
  const ids = listed.messages.slice(0, maxItems).map((m) => m.id)
  if (ids.length === 0) return { count: 0, messages: [] }

  const rawMessages = await mailbox.getMessages(ids)
  const normalized = rawMessages.map(normalizeGmailMessage)

  return {
    count: normalized.length,
    messages: normalized.map((m) => ({
      gmail_message_id: m.messageId,
      thread_id: m.threadId,
      from_email: m.fromEmail,
      from_name: m.fromName,
      subject: m.subject,
      snippet: m.snippet,
      body_preview: m.bodyPreview,
      received_at: m.receivedAt,
      is_read: m.isRead,
      labels: m.labels,
    })),
  }
}

async function resolveGmailMessageIds(
  supabase: SupabaseClient,
  userId: string,
  payload: GmailCleanPayload,
): Promise<string[]> {
  const explicitGmailIds = (payload.gmail_message_ids ?? []).map((id) => String(id).trim()).filter(Boolean)
  if (explicitGmailIds.length > 0) return explicitGmailIds

  const localIds = (payload.message_ids ?? []).map((id) => String(id).trim()).filter(Boolean)
  if (localIds.length > 0) {
    const { data, error } = await supabase
      .from('inbox_messages')
      .select('message_id')
      .eq('user_id', userId)
      .eq('provider', 'google')
      .in('id', localIds)
    if (error) throw new Error(error.message)
    return (data ?? []).map((row) => row.message_id).filter(Boolean)
  }

  if (typeof payload.query === 'string' && payload.query.trim().length > 0) {
    const mailbox = await requireGmailMailbox(supabase, userId, 'read')
    const hardLimit = Math.min(Math.max(payload.max_items ?? 100, 1), 500)
    const ids: string[] = []
    let pageToken: string | undefined
    while (ids.length < hardLimit) {
      const batchSize = Math.min(100, hardLimit - ids.length)
      const listed = await mailbox.listMessages({
        maxResults: batchSize,
        pageToken,
        query: payload.query.trim(),
      })
      ids.push(...listed.messages.map((m) => m.id))
      if (!listed.nextPageToken || listed.messages.length === 0) break
      pageToken = listed.nextPageToken
    }
    return [...new Set(ids)].slice(0, hardLimit)
  }

  // No explicit IDs and no query — fetch directly from Gmail inbox
  const maxItems = Math.min(Math.max(payload.max_items ?? 150, 1), 500)
  const mailbox = await requireGmailMailbox(supabase, userId, 'read')
  const deepQuery = 'in:inbox (category:promotions OR category:social OR category:forums OR category:updates OR older_than:21d)'
  const ids: string[] = []
  let pageToken: string | undefined
  while (ids.length < maxItems) {
    const batchSize = Math.min(100, maxItems - ids.length)
    const listed = await mailbox.listMessages({
      maxResults: batchSize,
      pageToken,
      query: deepQuery,
    })
    ids.push(...listed.messages.map((m) => m.id))
    if (!listed.nextPageToken || listed.messages.length === 0) break
    pageToken = listed.nextPageToken
  }
  if (ids.length > 0) {
    return [...new Set(ids)].slice(0, maxItems)
  }

  // Final fallback: check local inbox_messages table
  const { data, error } = await supabase
    .from('inbox_messages')
    .select('message_id')
    .eq('user_id', userId)
    .eq('provider', 'google')
    .order('received_at', { ascending: false })
    .limit(maxItems)

  if (error) throw new Error(error.message)
  return (data ?? []).map((row) => row.message_id).filter(Boolean)
}

/** Categories that are safe to auto-archive/trash during cleanup */
const CLEANABLE_CATEGORIES = new Set(['marketing', 'social', 'forums', 'updates'])

/** Suggested actions that permit cleanup */
const CLEANABLE_ACTIONS = new Set(['archive', 'none'])

function getHeader(headers: Array<{ name: string; value: string }>, name: string): string | null {
  const h = headers.find((h) => h.name.toLowerCase() === name.toLowerCase())
  return h?.value ?? null
}

function parseFromHeader(raw: string): { email: string; name: string | null } {
  const match = raw.match(/^(.+?)\s*<([^>]+)>$/)
  if (match) return { name: match[1].replace(/^["']|["']$/g, '').trim(), email: match[2].trim().toLowerCase() }
  return { email: raw.trim().toLowerCase(), name: null }
}

function rawToClassifiable(raw: { id: string; labelIds?: string[]; snippet: string; payload: { headers: Array<{ name: string; value: string }>; parts?: Array<{ mimeType: string }> } }): EmailForClassification {
  const from = parseFromHeader(getHeader(raw.payload.headers, 'From') ?? '')
  const importance = getHeader(raw.payload.headers, 'Importance')?.toLowerCase()
  const hasParts = (raw.payload.parts ?? []).length > 1
  return {
    fromEmail: from.email,
    fromName: from.name,
    subject: getHeader(raw.payload.headers, 'Subject'),
    snippet: raw.snippet ?? '',
    labels: raw.labelIds ?? [],
    hasAttachments: hasParts,
    importance: importance === 'high' ? 'high' : importance === 'low' ? 'low' : 'normal',
  }
}

async function countInboxThreads(mailbox: GmailMailbox, maxItems = 50000): Promise<number> {
  return mailbox.countThreads('in:inbox', maxItems)
}

async function verifyGmailThreadPostAction(mailbox: GmailMailbox, threadId: string): Promise<{ inboxRemoved: boolean; trashPresent: boolean }> {
  const thread = await mailbox.getThread(threadId)
  const labels = new Set((thread.messages ?? []).flatMap((msg) => msg.labelIds ?? []))
  return {
    inboxRemoved: !labels.has('INBOX'),
    trashPresent: labels.has('TRASH'),
  }
}

async function executeGmailClean(supabase: SupabaseClient, userId: string, payload: GmailCleanPayload) {
  const productTier = await resolveFreshBillingTier(userId)
  const limits = TIER_LIMITS[productTier]
  const actions = new Set(payload.allowed_actions ?? ['archive', 'mark_read'])
  const wantsTrash = actions.has('trash') || actions.has('delete')
  // Marking mail read is non-destructive: a mark_read-only run applies to every
  // matched thread, bypassing the keep-protection meant for archive/trash.
  const markReadOnly = actions.has('mark_read') && !actions.has('archive') && !wantsTrash
  const cappedPayload: GmailCleanPayload = {
    ...payload,
    max_items: Math.min(Math.max(payload.max_items ?? 150, 1), limits.gmailCleanMaxItems),
  }

  const mailbox = await requireGmailMailbox(supabase, userId, wantsTrash || actions.has('archive') || actions.has('mark_read') ? 'modify' : 'read')

  const messageIds = await resolveGmailMessageIds(supabase, userId, cappedPayload)
  if (messageIds.length === 0) {
    return { affected: 0, archived: 0, marked_read: 0, trashed: 0, classified: 0, kept: 0, query: payload.query ?? null }
  }

  // Pre-fetch full message metadata for classification + label checks
  const rawMessages = await mailbox.getMessages(messageIds)
  const messageLabels = new Map<string, Set<string>>()
  for (const msg of rawMessages) {
    messageLabels.set(msg.id, new Set(msg.labelIds ?? []))
  }

  // Build classifier context from user's contacts
  const { data: contacts } = await supabase
    .from('contacts')
    .select('email')
    .eq('user_id', userId)
  const knownContactEmails = new Set((contacts ?? []).map((c) => String(c.email).toLowerCase()))
  const classifierCtx: ClassifierContext = {
    knownContactEmails,
    frequentSenderEmails: knownContactEmails, // treat all contacts as frequent for now
  }

  let archived = 0
  let markedRead = 0
  let trashed = 0
  let skipped = 0
  let kept = 0
  let classified = 0
  let processedThreads = 0
  let attemptedTrash = 0
  let apiTrashSuccess = 0
  let apiTrashFail = 0
  let verifiedRemovedFromInbox = 0
  let verifiedInTrash = 0
  let verificationFail = 0
  const errors: string[] = []
  const classifications: Array<{ id: string; category: string; action: string; tier: number }> = []

  let beforeInboxThreads: number | null = null
  let afterInboxThreads: number | null = null
  const executionAudit: Array<{
    thread_id: string
    decided: 'keep' | 'trash' | 'modify' | 'skip'
    executed: 'none' | 'threads.trash' | 'threads.modify'
    remove_label_ids?: string[]
    api_ok: boolean
    verified_inbox_removed?: boolean
    verified_trash_present?: boolean
    error?: string
  }> = []
  try {
    beforeInboxThreads = await countInboxThreads(mailbox)
  } catch (err) {
    errors.push(`count inbox before: ${err instanceof Error ? err.message : 'unknown'}`)
  }

  type ThreadDecision = {
    threadId: string
    keep: boolean
    trash: boolean
    hadInbox: boolean
  }
  const threadDecisionMap = new Map<string, ThreadDecision>()

  const preClassified = new Map<string, { classification: ReturnType<typeof classifyTier1> | null; email: EmailForClassification }>()
  const ambiguous: Array<{ id: string; threadId: string; email: EmailForClassification }> = []

  for (const raw of rawMessages) {
    const email = rawToClassifiable(raw as never)
    const tier1 = classifyTier1(email, classifierCtx)
    preClassified.set(raw.id, { classification: tier1, email })
    if (!tier1) ambiguous.push({ id: raw.id, threadId: raw.threadId, email })
  }

  const tier2Map = new Map<string, ReturnType<typeof parseTier2Response>>()
  const limitedAmbiguous = ambiguous.slice(0, limits.llmBatchMaxItems)
  for (let i = 0; i < limitedAmbiguous.length; i += limits.llmBatchSize) {
    const batch = limitedAmbiguous.slice(i, i + limits.llmBatchSize)
    try {
      const result = await callOpenAiBatchClassify(userId, batch, classifierCtx)
      for (const [id, parsed] of result.entries()) tier2Map.set(id, parsed)
    } catch (err) {
      console.warn(`[gmail.clean] Tier 2 batch classification failed (${batch.length} items): ${err instanceof Error ? err.message : 'unknown'}`)
      for (const item of batch) {
        try {
          const prompt = buildClassifierPrompt(item.email, classifierCtx)
          const llm = await callOpenAiJson(userId, prompt)
          const parsed = parseTier2Response(JSON.stringify(llm))
          if (parsed) tier2Map.set(item.id, parsed)
        } catch {
          // keep fallback behavior below
        }
      }
    }
  }

  for (const raw of rawMessages) {
    const messageId = raw.id
    const threadId = raw.threadId
    const labels = messageLabels.get(messageId) ?? new Set<string>()

    const threadDecision = threadDecisionMap.get(threadId) ?? { threadId, keep: false, trash: false, hadInbox: false }

    // ── Classify before acting ──
    const pre = preClassified.get(messageId)
    const email = pre?.email ?? rawToClassifiable(raw as never)
    let classification = pre?.classification ?? null
    let tier = 1

    if (!classification) {
      classification = tier2Map.get(messageId) ?? null
      tier = 2
    }

    // Fallback if both tiers fail
    if (!classification) {
      classification = {
        category: 'other',
        priorityScore: 0.5,
        suggestedAction: 'review',
        reasoning: 'Classification failed, keeping message safe.',
        tier: 2,
      }
      tier = 2
    }

    classified += 1
    classifications.push({ id: messageId, category: classification.category, action: classification.suggestedAction, tier })
    console.log('[gmail.clean] classification', {
      messageId,
      category: classification.category,
      action: classification.suggestedAction,
      classifierTier: tier,
      priority: classification.priorityScore.toFixed(2),
    })

    // Decision: only clean if the classifier says it's safe
    const isSafeToClean = CLEANABLE_CATEGORIES.has(classification.category) || CLEANABLE_ACTIONS.has(classification.suggestedAction)
    const isImportant = classification.category === 'action_required' || classification.category === 'scheduling' ||
      classification.suggestedAction === 'reply' || classification.suggestedAction === 'review' || classification.suggestedAction === 'schedule'
    const isHighPriority = classification.priorityScore >= 0.6
    const ageDays = Math.floor((Date.now() - Number(raw.internalDate || Date.now())) / (1000 * 60 * 60 * 24))
    const isOldLowValue = ageDays >= 14 && (classification.category === 'marketing' || classification.category === 'social' || classification.category === 'forums' || classification.category === 'updates')
    const isProtectedByLabel = labels.has('CATEGORY_PRIMARY') || labels.has('IMPORTANT') || labels.has('STARRED')
    const isLowPriority = classification.priorityScore <= 0.25
    const hasLowValueCategoryLabel = labels.has('CATEGORY_PROMOTIONS') || labels.has('CATEGORY_SOCIAL') || labels.has('CATEGORY_FORUMS') || labels.has('CATEGORY_UPDATES')
    const highConfidenceLowValue =
      isSafeToClean &&
      !isImportant &&
      !isHighPriority &&
      isLowPriority &&
      (hasLowValueCategoryLabel || isOldLowValue || classification.suggestedAction === 'archive')

    if (labels.has('INBOX')) {
      threadDecision.hadInbox = true
    }
    if (labels.has('SPAM') && wantsTrash) {
      threadDecision.trash = true
    }
    if (wantsTrash && highConfidenceLowValue) {
      threadDecision.trash = true
    }
    if (isProtectedByLabel) {
      threadDecision.keep = true
    }
    if (isImportant || (isHighPriority && !isSafeToClean && !isOldLowValue)) {
      threadDecision.keep = true
    }
    if (!isSafeToClean && !wantsTrash) {
      threadDecision.keep = true
    }
    threadDecisionMap.set(threadId, threadDecision)
  }

  let mutationCount = 0

  for (const decision of threadDecisionMap.values()) {
    if (mutationCount >= limits.gmailCleanMaxMutations) {
      skipped += 1
      executionAudit.push({
        thread_id: decision.threadId,
        decided: 'skip',
        executed: 'none',
        api_ok: true,
        error: `mutation cap reached for tier ${productTier}`,
      })
      continue
    }
    if (decision.keep && !markReadOnly) {
      kept += 1
      executionAudit.push({
        thread_id: decision.threadId,
        decided: 'keep',
        executed: 'none',
        api_ok: true,
      })
      continue
    }

    if (decision.trash) {
      attemptedTrash += 1
      let apiOk = false
      let verifiedInboxRemoved: boolean | undefined
      let verifiedTrashPresent: boolean | undefined
      let auditError: string | undefined
      try {
        await mailbox.trashThread(decision.threadId)
        apiTrashSuccess += 1
        apiOk = true
        mutationCount += 1
        await delay(35)
      } catch (err) {
        apiTrashFail += 1
        auditError = err instanceof Error ? err.message : 'unknown'
        errors.push(`trash thread ${decision.threadId}: ${auditError}`)
      }

      if (apiOk) {
        try {
          const verify = await verifyGmailThreadPostAction(mailbox, decision.threadId)
          verifiedInboxRemoved = verify.inboxRemoved
          verifiedTrashPresent = verify.trashPresent
          if (decision.hadInbox && verify.inboxRemoved) verifiedRemovedFromInbox += 1
          if (verify.trashPresent) {
            verifiedInTrash += 1
            trashed += 1
            processedThreads += 1
          }
        } catch (err) {
          verificationFail += 1
          auditError = auditError ?? `verify failed: ${err instanceof Error ? err.message : 'unknown'}`
          errors.push(`verify thread ${decision.threadId}: ${err instanceof Error ? err.message : 'unknown'}`)
        }

        await supabase
          .from('inbox_messages')
          .update({
            labels: ['trashed'],
            is_stale: true,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId)
          .eq('provider', 'google')
          .eq('thread_id', decision.threadId)
      }

      executionAudit.push({
        thread_id: decision.threadId,
        decided: 'trash',
        executed: apiOk ? 'threads.trash' : 'none',
        api_ok: apiOk,
        verified_inbox_removed: verifiedInboxRemoved,
        verified_trash_present: verifiedTrashPresent,
        error: auditError,
      })
      continue
    }

    const removeLabelIds: string[] = []
    if (actions.has('archive')) removeLabelIds.push('INBOX')
    if (actions.has('mark_read')) removeLabelIds.push('UNREAD')

    // If this run only allows destructive cleanup (trash/delete), do not silently skip.
    // Move thread out of inbox via trash so outcome is visible in Gmail immediately.
    if (removeLabelIds.length === 0 && wantsTrash) {
      attemptedTrash += 1
      let apiOk = false
      let verifiedInboxRemoved: boolean | undefined
      let verifiedTrashPresent: boolean | undefined
      let auditError: string | undefined
      try {
        await mailbox.trashThread(decision.threadId)
        apiTrashSuccess += 1
        apiOk = true
        mutationCount += 1
        await delay(35)
      } catch (err) {
        apiTrashFail += 1
        auditError = err instanceof Error ? err.message : 'unknown'
        errors.push(`trash thread ${decision.threadId}: ${auditError}`)
      }

      if (apiOk) {
        try {
          const verify = await verifyGmailThreadPostAction(mailbox, decision.threadId)
          verifiedInboxRemoved = verify.inboxRemoved
          verifiedTrashPresent = verify.trashPresent
          if (decision.hadInbox && verify.inboxRemoved) verifiedRemovedFromInbox += 1
          if (verify.trashPresent) {
            verifiedInTrash += 1
            trashed += 1
            processedThreads += 1
          }
        } catch (err) {
          verificationFail += 1
          auditError = auditError ?? `verify failed: ${err instanceof Error ? err.message : 'unknown'}`
          errors.push(`verify thread ${decision.threadId}: ${err instanceof Error ? err.message : 'unknown'}`)
        }

        await supabase
          .from('inbox_messages')
          .update({
            labels: ['trashed'],
            is_stale: true,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId)
          .eq('provider', 'google')
          .eq('thread_id', decision.threadId)
      }

      executionAudit.push({
        thread_id: decision.threadId,
        decided: 'trash',
        executed: apiOk ? 'threads.trash' : 'none',
        api_ok: apiOk,
        verified_inbox_removed: verifiedInboxRemoved,
        verified_trash_present: verifiedTrashPresent,
        error: auditError,
      })
      continue
    }

    if (removeLabelIds.length === 0) {
      skipped += 1
      executionAudit.push({
        thread_id: decision.threadId,
        decided: 'skip',
        executed: 'none',
        api_ok: true,
      })
      continue
    }

    let modified = false
    let verifiedInboxRemoved: boolean | undefined
    let auditError: string | undefined
    try {
      await mailbox.modifyThread(decision.threadId, { removeLabelIds })
      if (removeLabelIds.includes('INBOX')) archived += 1
      if (removeLabelIds.includes('UNREAD')) markedRead += 1
      processedThreads += 1
      modified = true
      mutationCount += 1
      await delay(35)
    } catch (err) {
      auditError = err instanceof Error ? err.message : 'unknown'
      errors.push(`modify thread ${decision.threadId}: ${auditError}`)
    }

    if (modified) {
      try {
        const verify = await verifyGmailThreadPostAction(mailbox, decision.threadId)
        verifiedInboxRemoved = verify.inboxRemoved
        if (decision.hadInbox && verify.inboxRemoved) verifiedRemovedFromInbox += 1
      } catch (err) {
        verificationFail += 1
        auditError = auditError ?? `verify failed: ${err instanceof Error ? err.message : 'unknown'}`
        errors.push(`verify thread ${decision.threadId}: ${err instanceof Error ? err.message : 'unknown'}`)
      }

      const localPatch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      }
      if (actions.has('mark_read')) localPatch.is_read = true
      if (actions.has('archive')) localPatch.labels = ['archived']
      await supabase
        .from('inbox_messages')
        .update(localPatch)
        .eq('user_id', userId)
        .eq('provider', 'google')
        .eq('thread_id', decision.threadId)
    }

    executionAudit.push({
      thread_id: decision.threadId,
      decided: 'modify',
      executed: modified ? 'threads.modify' : 'none',
      remove_label_ids: removeLabelIds,
      api_ok: modified,
      verified_inbox_removed: verifiedInboxRemoved,
      error: auditError,
    })
  }

  try {
    afterInboxThreads = await countInboxThreads(mailbox)
  } catch (err) {
    errors.push(`count inbox after: ${err instanceof Error ? err.message : 'unknown'}`)
  }

  return {
    affected: processedThreads,
    processed_threads: processedThreads,
    action_count: archived + markedRead + trashed,
    fetched: rawMessages.length,
    classified,
    archived,
    marked_read: markedRead,
    trashed,
    attempted_trash: attemptedTrash,
    api_trash_success: apiTrashSuccess,
    api_trash_fail: apiTrashFail,
    verified_removed_from_inbox: verifiedRemovedFromInbox,
    verified_in_trash: verifiedInTrash,
    verification_fail: verificationFail,
    product_tier: productTier,
    max_items_applied: cappedPayload.max_items,
    mutation_cap: limits.gmailCleanMaxMutations,
    before_inbox_threads: beforeInboxThreads,
    after_inbox_threads: afterInboxThreads,
    inbox_delta: beforeInboxThreads !== null && afterInboxThreads !== null ? beforeInboxThreads - afterInboxThreads : null,
    skipped,
    kept,
    errors: errors.length > 0 ? errors : undefined,
    classifications: classifications.slice(0, 20), // first 20 for diagnostics
    execution_audit: executionAudit.slice(0, 50),
    query: payload.query ?? null,
  }
}

async function executeGmailSend(supabase: SupabaseClient, userId: string, payload: GmailSendPayload) {
  const productTier = await resolveFreshBillingTier(userId)
  const limits = TIER_LIMITS[productTier]
  if (!limits.gmailSendEnabled) {
    throw new Error('gmail.send is not enabled on your current plan')
  }

  const sentToday = await getTodayCompletedContractCount(supabase, userId, 'gmail.send')
  if (sentToday >= limits.gmailSendDailyCap) {
    throw new Error(`Daily gmail.send limit reached for tier ${productTier}`)
  }

  await requireGoogleConnection(supabase, userId, 'send')
  const to = (payload.to ?? []).map((v) => String(v).trim()).filter(Boolean)
  if (to.length === 0) throw new Error('gmail.send requires at least one recipient')
  if (!payload.subject || !payload.body) throw new Error('gmail.send requires subject and body')

  const sendResult = await executeSendEmail(
    supabase as never,
    userId,
    {
      provider: 'google',
      to,
      cc: payload.cc ?? [],
      bcc: payload.bcc ?? [],
      subject: payload.subject,
      body: payload.body,
    },
    new Map(),
  )

  if (sendResult.status !== 'completed') {
    if (sendResult.status === 'failed') throw new Error(sendResult.error)
    throw new Error(sendResult.reason)
  }

  return {
    ...sendResult.result,
    product_tier: productTier,
    sent_today: sentToday + (sendResult.result.held === true ? 0 : 1),
    daily_cap: limits.gmailSendDailyCap,
  }
}

async function executeEmailDraft(supabase: SupabaseClient, userId: string, payload: EmailDraftPayload) {
  const { data: authRow } = await supabase
    .from('calendar_integrations')
    .select('provider')
    .eq('user_id', userId)
    .in('provider', ['google', 'microsoft'])
    .eq('status', 'active')
    .limit(1)

  const defaultProvider = (authRow?.[0]?.provider as 'google' | 'microsoft' | undefined) ?? 'google'

  const prompt = `Draft a concise email as JSON.\n\nIntent: ${payload.intent ?? 'General outreach'}\nTo: ${(payload.to ?? []).join(', ')}\nSubject hint: ${payload.subject ?? ''}\nTone: ${payload.tone ?? 'formal'}\nExtra instructions: ${payload.instructions ?? ''}\n\nReturn JSON: {"subject":"...","body":"...","to":["..."],"provider":"google|microsoft"}`
  const json = await callOpenAiJson(userId, prompt)

  const subject = String(json.subject ?? payload.subject ?? 'Draft')
  const body = String(json.body ?? 'Hello,\n\n')
  const to = Array.isArray(json.to) ? json.to.map((v) => String(v)) : (payload.to ?? [])
  const provider = (json.provider === 'microsoft' ? 'microsoft' : defaultProvider)

  return {
    draft: {
      provider,
      to,
      cc: [],
      bcc: [],
      subject,
      body,
    },
  }
}

async function executeEmailReply(supabase: SupabaseClient, userId: string, payload: EmailReplyPayload) {
  const limit = Math.min(Math.max(payload.limit ?? 5, 1), 25)
  const explicitIds = payload.message_ids && payload.message_ids.length > 0
    ? payload.message_ids
    : (payload.message_id ? [payload.message_id] : [])

  let messages: Array<Record<string, unknown>> = []

  if (explicitIds.length > 0) {
    const { data, error } = await supabase
      .from('inbox_messages')
      .select('*')
      .eq('user_id', userId)
      .in('id', explicitIds)
      .limit(limit)
    if (error) throw new Error(error.message)
    messages = data ?? []
  } else {
    let query = supabase
      .from('inbox_messages')
      .select('*')
      .eq('user_id', userId)
      .order('received_at', { ascending: false })
      .limit(limit)

    if (payload.category) query = query.eq('category', payload.category)
    if (payload.unread_only ?? true) query = query.eq('is_read', false)

    const { data, error } = await query
    if (error) throw new Error(error.message)
    messages = data ?? []
  }

  if (messages.length === 0) throw new Error('No messages found for reply drafting')

  const { data: auth } = await supabase.auth.admin.getUserById(userId)
  const user = auth.user
  const userContext: UserContext = {
    userName: user?.user_metadata?.name ?? user?.email ?? 'User',
    userEmail: user?.email ?? '',
  }

  const drafts: Array<Record<string, unknown>> = []
  let sentCount = 0

  for (const message of messages) {
    const original: OriginalMessage = {
      fromEmail: String(message.from_email ?? ''),
      fromName: (message.from_name as string | null) ?? null,
      subject: (message.subject as string | null) ?? null,
      bodyPreview: (message.body_preview as string | null) ?? null,
      receivedAt: String(message.received_at ?? ''),
    }

    const prompt = buildReplyPrompt(original, userContext, [], payload.instructions)
    const json = await callOpenAiJson(userId, prompt)
    const parsed = parseReplyResponse(JSON.stringify(json))
    if (!parsed) continue

    const draft = {
      message_id: String(message.id),
      provider: payload.provider ?? (message.provider as 'google' | 'microsoft' | undefined) ?? 'google',
      to: [String(message.from_email ?? '')],
      cc: [],
      bcc: [],
      subject: parsed.subject,
      body: parsed.body,
      tone: parsed.suggestedTone,
    }

    if (payload.send) {
      const sendResult = await executeSendEmail(
        supabase as never,
        userId,
        draft,
        new Map(),
      )

      if (sendResult.status !== 'completed') {
        if (sendResult.status === 'failed') throw new Error(sendResult.error)
        throw new Error(sendResult.reason)
      }
      const sent = sendResult.result.held !== true
      if (sent) sentCount += 1
      drafts.push({ ...draft, sent, send_result: sendResult.result })
    } else {
      drafts.push({ ...draft, sent: false })
    }
  }

  return { drafted_count: drafts.length, sent_count: sentCount, drafts }
}

async function executeTaskCreate(supabase: SupabaseClient, userId: string, payload: TaskCreatePayload) {
  const toInsert: Array<Record<string, unknown>> = []

  if (payload.from_message_ids && payload.from_message_ids.length > 0) {
    const { data: messages, error } = await supabase
      .from('inbox_messages')
      .select('id, subject, snippet, from_email')
      .eq('user_id', userId)
      .in('id', payload.from_message_ids)
    if (error) throw new Error(error.message)

    for (const m of messages ?? []) {
      toInsert.push({
        user_id: userId,
        title: `Reply: ${m.subject ?? 'No subject'}`,
        notes: `${m.snippet ?? ''}\nFrom: ${m.from_email ?? ''}`.trim(),
        due_at: payload.due_at ?? null,
        priority: payload.priority ?? 'high',
        status: payload.status ?? 'inbox',
      })
    }
  } else if (payload.from_category) {
    const maxItems = Math.min(Math.max(payload.max_items ?? 5, 1), 25)
    const { data: messages, error } = await supabase
      .from('inbox_messages')
      .select('id, subject, snippet, from_email')
      .eq('user_id', userId)
      .eq('category', payload.from_category)
      .eq('is_read', false)
      .order('received_at', { ascending: false })
      .limit(maxItems)

    if (error) throw new Error(error.message)

    for (const m of messages ?? []) {
      toInsert.push({
        user_id: userId,
        title: `Reply: ${m.subject ?? 'No subject'}`,
        notes: `${m.snippet ?? ''}\nFrom: ${m.from_email ?? ''}`.trim(),
        due_at: payload.due_at ?? null,
        priority: payload.priority ?? 'high',
        status: payload.status ?? 'inbox',
      })
    }
  } else {
    if (!payload.title) throw new Error('task.create requires title when not deriving from inbox')
    toInsert.push({
      user_id: userId,
      title: payload.title,
      notes: payload.notes ?? null,
      due_at: payload.due_at ?? null,
      priority: payload.priority ?? 'medium',
      status: payload.status ?? 'inbox',
    })
  }

  if (toInsert.length === 0) return { created: 0, task_ids: [] }

  const { data: tasks, error } = await supabase
    .from('tasks')
    .insert(toInsert)
    .select('id, title, status, priority')

  if (error) throw new Error(error.message)

  return {
    created: tasks?.length ?? 0,
    task_ids: (tasks ?? []).map((t) => t.id),
    tasks: tasks ?? [],
  }
}

async function executeTaskSchedule(supabase: SupabaseClient, userId: string, payload: TaskSchedulePayload, idempotencyKey: string) {
  const tentative = payload.tentative ?? true
  const durationMin = Math.min(Math.max(payload.block_duration_minutes ?? 30, 15), 240)

  let taskIds: string[] = []

  if (payload.task_ids && payload.task_ids.length > 0) {
    taskIds = payload.task_ids
  } else if (payload.task_id) {
    taskIds = [payload.task_id]
  } else if (payload.task_title) {
    const createRes = await executeTaskCreate(supabase, userId, { title: payload.task_title, priority: 'medium', status: 'ready' })
    taskIds = createRes.task_ids as string[]
  } else if (payload.by_query) {
    let query = supabase
      .from('tasks')
      .select('id')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(payload.by_query.limit ?? 3, 1), 20))

    if (payload.by_query.status) query = query.eq('status', payload.by_query.status)
    if (payload.by_query.priority) query = query.eq('priority', payload.by_query.priority)

    const { data, error } = await query
    if (error) throw new Error(error.message)
    taskIds = (data ?? []).map((t) => t.id)
  }

  if (taskIds.length === 0) throw new Error('task.schedule_block requires task_id/task_ids/task_title/by_query')

  const baseStart = payload.start_time ? new Date(payload.start_time) : new Date()
  if (!payload.start_time) {
    const rounded = new Date(baseStart)
    rounded.setMinutes(rounded.getMinutes() + 30 - (rounded.getMinutes() % 30), 0, 0)
    baseStart.setTime(rounded.getTime())
  }

  const scheduled: Array<Record<string, unknown>> = []

  for (let i = 0; i < taskIds.length; i++) {
    const taskId = taskIds[i]
    const slotStart = new Date(baseStart.getTime() + i * durationMin * 60 * 1000)
    const slotEnd = payload.end_time && i === 0
      ? new Date(payload.end_time)
      : new Date(slotStart.getTime() + durationMin * 60 * 1000)

    const perTaskIdempotency = `${idempotencyKey}:${taskId}:${i}`
    const { data: existing } = await supabase
      .from('task_blocks')
      .select('*')
      .eq('user_id', userId)
      .eq('idempotency_key', perTaskIdempotency)
      .maybeSingle()

    if (existing) {
      scheduled.push({ task_id: taskId, task_block_id: existing.id, idempotent: true })
      continue
    }

    const { data: task, error: taskError } = await supabase
      .from('tasks')
      .select('*')
      .eq('id', taskId)
      .eq('user_id', userId)
      .single()
    if (taskError || !task) throw new Error(`Task not found: ${taskId}`)

    const eventStatus = tentative ? 'tentative' : 'scheduled'
    const { data: event, error: eventError } = await supabase
      .from('user_events')
      .insert({
        user_id: userId,
        title: task.title,
        description: task.notes,
        start_time: slotStart.toISOString(),
        end_time: slotEnd.toISOString(),
        status: eventStatus,
        kind: 'task_block',
        task_id: taskId,
        color: '#0f766e',
        all_day: false,
        location: null,
        is_recurring: false,
      })
      .select('*')
      .single()
    if (eventError || !event) throw new Error(eventError?.message ?? 'Failed creating task event')

    const { data: block, error: blockError } = await supabase
      .from('task_blocks')
      .insert({
        task_id: taskId,
        user_event_id: event.id,
        user_id: userId,
        block_state: tentative ? 'tentative' : 'confirmed',
        start_time: slotStart.toISOString(),
        end_time: slotEnd.toISOString(),
        idempotency_key: perTaskIdempotency,
      })
      .select('*')
      .single()
    if (blockError || !block) throw new Error(blockError?.message ?? 'Failed creating task block')

    await supabase
      .from('tasks')
      .update({ status: 'scheduled', updated_at: new Date().toISOString() })
      .eq('id', taskId)
      .eq('user_id', userId)

    scheduled.push({
      task_id: taskId,
      task_block_id: block.id,
      user_event_id: event.id,
      start_time: slotStart.toISOString(),
      end_time: slotEnd.toISOString(),
      idempotent: false,
    })
  }

  return { scheduled_count: scheduled.length, scheduled }
}

/**
 * Runs one automation contract. Automations carry out a model's decisions
 * (what to archive, trash, reply or send), so the whole run is agent access
 * (SEC-015, SEC-014): Gmail goes through the agent grant once it is on, and
 * any email the run writes waits for the owner's Send click (SEC-013).
 */
export function executeAllowedContract(
  supabase: SupabaseClient,
  contract: string,
  userId: string,
  payload: Record<string, unknown>,
  idempotencyKey: string,
) {
  return runAsAgent(currentAgentFeature() ?? 'automation', () => runAllowedContract(supabase, contract, userId, payload, idempotencyKey))
}

async function runAllowedContract(
  supabase: SupabaseClient,
  contract: string,
  userId: string,
  payload: Record<string, unknown>,
  idempotencyKey: string,
) {
  // Inbox reads/cleanup need restricted Gmail scopes: limited beta (SEC-009).
  if (INBOX_CONTRACTS.has(contract) && !(await canUserIdUseGmailInbox(supabase, userId))) {
    throw new InboxBetaError()
  }

  if (contract === 'inbox.read') {
    return executeInboxRead(supabase, userId, payload as unknown as InboxReadPayload)
  }

  if (contract === 'inbox.classify') {
    return executeInboxClassify(supabase, userId, payload as unknown as InboxClassifyPayload)
  }

  if (contract === 'inbox.clean') {
    return executeInboxClean(supabase, userId, payload as unknown as InboxCleanPayload)
  }

  if (contract === 'inbox.archive') {
    return executeInboxArchive(supabase, userId, payload as unknown as InboxArchivePayload)
  }

  if (contract === 'inbox.delete') {
    return executeInboxDelete(supabase, userId, payload as unknown as InboxDeletePayload)
  }

  if (contract === 'gmail.read') {
    return executeGmailRead(supabase, userId, payload as unknown as GmailReadPayload)
  }

  if (contract === 'gmail.clean') {
    return executeGmailClean(supabase, userId, payload as unknown as GmailCleanPayload)
  }

  if (contract === 'gmail.send') {
    return executeGmailSend(supabase, userId, payload as unknown as GmailSendPayload)
  }

  if (contract === 'email.draft') {
    return executeEmailDraft(supabase, userId, payload as unknown as EmailDraftPayload)
  }

  if (contract === 'email.reply') {
    return executeEmailReply(supabase, userId, payload as unknown as EmailReplyPayload)
  }

  if (contract === 'email.send') {
    const sendResult = await executeSendEmail(
      supabase as never,
      userId,
      payload,
      new Map(),
    )

    if (sendResult.status !== 'completed') {
      if (sendResult.status === 'failed') {
        throw new Error(sendResult.error)
      }
      throw new Error(sendResult.reason)
    }

    return sendResult.result
  }

  if (contract === 'task.create') {
    return executeTaskCreate(supabase, userId, payload as unknown as TaskCreatePayload)
  }

  if (contract === 'task.schedule_block') {
    return executeTaskSchedule(supabase, userId, payload as unknown as TaskSchedulePayload, idempotencyKey)
  }

  throw new Error(`Unsupported contract: ${contract}`)
}
