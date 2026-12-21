/**
 * CMP-023: the companion's "Ask ScholarCal" chat talks to the same assistant
 * as the web app (POST /api/assistant/schedule), so it can create, move and
 * cancel events, read attached files and search the web. Questions about what
 * was said in a meeting still go to the cited meeting search (CMP-008).
 *
 * Mapping a response to a chat turn is pure (agentResultTurn); the HTTP calls
 * live in CompanionAgentClient, which takes its fetch by injection so it is
 * tested without a network.
 */
import { MAX_CHAT_ATTACHMENTS, isSupportedChatAttachment, MAX_CHAT_ATTACHMENT_BYTES } from '../../../lib/assistant/chatAttachments'
import { parseUsageLimitPayload } from '../../../lib/billing/usageLimit'
import { SearchTriggerPolicy } from '../../../lib/assistant/search/SearchTriggerPolicy'
import { summarizeCompletedWorkflowBatch, type WorkflowBatchStep } from '../../../lib/scheduling/workflowBatchSummary'
import { safeAppLink, type AssistantTurn, type ChatTurn } from './chatState'

export type CompanionChatRoute = 'meetings' | 'assistant'

/** What the agent needs to apply a proposal it showed with a Confirm button. */
export type AgentConfirmAction =
  | { kind: 'intent'; intent: unknown; commandId: string; availabilityOverride: boolean; force: boolean; label: string }
  /** A multi-event proposal (batch_proposal) or a workflow step waiting for a yes. */
  | { kind: 'workflow'; workflowId: string; stepId: string | null; label: string; resolution?: 'force' }

export type AgentTurn = Extract<AssistantTurn, { kind: 'agent' }>

const MEETING_RECALL = /\b(?:said|say|says|discuss(?:ed|ion)?|decid(?:e|ed)|mention(?:ed)?|talk(?:ed)? about|transcript|recap|summar(?:y|ize|ise)|takeaways?|action items?|notes? from|in (?:the|my|our|that|last|today'?s|yesterday'?s) (?:meeting|call|lecture|class|session))\b/
const CALENDAR_CHANGE = /\b(?:schedule|book|add|put|create|move|reschedule|cancel|delete|remind|block off|set up|plan)\b/

/**
 * A question picked from the live meeting insights, or one about what was said
 * in a meeting, is answered from meetings with citations. Everything else, and
 * anything that asks to change the calendar, goes to the assistant.
 */
const webPolicy = new SearchTriggerPolicy()

export function routeCompanionQuestion(question: string, options: { fromInsight?: boolean; hasAttachments?: boolean } = {}): CompanionChatRoute {
  if (options.hasAttachments) return 'assistant'
  if (options.fromInsight) return 'meetings'
  // A typed web request ("open <url> and summarize it") is never meeting recall.
  // A link only mentioned in a meeting question ("what did they say about https://…") stays meeting recall.
  if (webPolicy.requestsWebLookup(question)) return 'assistant'
  const text = question.toLowerCase()
  if (CALENDAR_CHANGE.test(text)) return 'assistant'
  return MEETING_RECALL.test(text) ? 'meetings' : 'assistant'
}

/** The text of a turn as the assistant's conversation history sees it. */
function turnText(turn: ChatTurn): string {
  if (turn.role === 'user') return turn.text
  if (turn.kind === 'answer') return turn.segments.map((segment) => segment.type === 'text' ? segment.text : segment.title).join('')
  return turn.text
}

/** The last few exchanges, in the shape /api/assistant/schedule accepts. */
export function agentHistory(turns: ChatTurn[], limit = 12): Array<{ role: 'user' | 'assistant'; content: string }> {
  return turns
    .map((turn) => ({ role: turn.role, content: turnText(turn).trim().slice(0, 4000) }))
    .filter((item) => item.content.length > 0)
    .slice(-limit)
}

function webSources(value: unknown): Array<{ title: string; href: string }> {
  if (!Array.isArray(value)) return []
  return value.flatMap((source) => {
    const record = source && typeof source === 'object' ? source as Record<string, unknown> : null
    if (typeof record?.url !== 'string') return []
    try {
      const url = new URL(record.url)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return []
      const title = typeof record.title === 'string' && record.title.trim() ? record.title.trim() : url.hostname.replace(/^www\./, '')
      return [{ title, href: url.toString() }]
    } catch {
      return []
    }
  }).slice(0, 5)
}

function text(data: Record<string, unknown>, fallback: string): string {
  for (const key of ['assistant_message', 'message']) {
    const value = data[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return fallback
}

function agent(textValue: string, extra: Partial<Omit<AgentTurn, 'role' | 'kind' | 'text'>> = {}): AgentTurn {
  return { role: 'assistant', kind: 'agent', text: textValue, sources: [], confirm: null, link: null, ...extra }
}

/**
 * The decision a paused workflow step needs: a yes (Confirm) or, for a step
 * that hit a calendar conflict, Schedule anyway. Cancel stops the workflow.
 */
function workflowDecision(workflowId: string, step: { id?: unknown; status?: unknown } | null | undefined, message = ''): AgentTurn | null {
  if (typeof step?.id !== 'string') return null
  if (step.status === 'awaiting_confirmation') {
    return agent(message || 'The next step needs your OK.', { confirm: { kind: 'workflow', workflowId, stepId: step.id, label: 'Confirm' } })
  }
  if (step.status === 'awaiting_conflict_resolution') {
    return agent(message || 'One of these conflicts with something on your calendar. Nothing more was added yet.', {
      confirm: { kind: 'workflow', workflowId, stepId: step.id, label: 'Schedule anyway', resolution: 'force' },
    })
  }
  return null
}

/** Flows the panel is too small for continue in the full app. */
const OPEN_IN_APP_STAGES = new Set([
  'workflow', 'proposed_multi', 'email_draft', 'email_send_confirm',
  'negotiation_started', 'negotiation_status', 'negotiation_fallback',
])

/**
 * Turns a POST /api/assistant/schedule or /api/assistant/confirm response into
 * the assistant's chat turn. `commandId` is the command the request carried,
 * reused when the turn's Confirm button applies the proposal so a retry never
 * creates a second event.
 */
export function agentResultTurn(status: number, body: unknown, origin: string, commandId: string): AssistantTurn {
  const data = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const limit = parseUsageLimitPayload(data)
  if (limit) {
    return {
      role: 'assistant', kind: 'quota',
      text: `You've used this week's AI requests. It resets ${new Date(limit.reset_at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}.`,
      actionHref: safeAppLink('/pricing', origin), actionLabel: 'See plans',
    }
  }
  const stage = typeof data.stage === 'string' ? data.stage : null
  if (stage === 'conflict' && data.intent) {
    return agent(text(data, 'That time conflicts with something on your calendar. Nothing was scheduled.'), {
      confirm: { kind: 'intent', intent: data.intent, commandId, availabilityOverride: false, force: true, label: 'Schedule anyway' },
    })
  }
  if (status === 401) return { role: 'assistant', kind: 'error', text: 'Your session expired. Sign in to ScholarCal again.', actionHref: null, actionLabel: null }
  if (status < 200 || status >= 300) {
    const message = typeof data.error === 'string' && data.error.trim() ? data.error.trim() : 'Could not do that right now. Please try again.'
    return { role: 'assistant', kind: 'error', text: message, actionHref: null, actionLabel: null }
  }
  if (stage === 'answer') {
    return agent(text(data, 'I looked that up but came back empty handed.'), { sources: webSources(data.sources) })
  }
  if (stage === 'confirmed') {
    const eventId = typeof data.eventId === 'string' ? data.eventId
      : data.event && typeof data.event === 'object' && typeof (data.event as { id?: unknown }).id === 'string' ? (data.event as { id: string }).id
        : null
    const href = safeAppLink(eventId ? `/dashboard?event=${encodeURIComponent(eventId)}` : '/dashboard', origin)
    return agent(text(data, 'Added to your calendar.'), { link: href ? { href, label: 'Open in calendar' } : null })
  }
  if ((stage === 'proposed' || stage === 'availability_unverified') && data.intent) {
    return agent(text(data, 'Want me to make this change?'), {
      confirm: { kind: 'intent', intent: data.intent, commandId, availabilityOverride: stage === 'availability_unverified', force: false, label: 'Confirm' },
    })
  }
  // A multi-event proposal is confirmed here as one batch (workflow confirm_all).
  if (stage === 'batch_proposal' && typeof data.workflow_id === 'string') {
    return agent(text(data, 'I found open time for each item. Confirm to add them all.'), {
      confirm: { kind: 'workflow', workflowId: data.workflow_id, stepId: null, label: 'Add all' },
    })
  }
  // A workflow paused on a step that needs a yes, or on a conflict, is decided here.
  if (stage === 'workflow' && typeof data.workflow_id === 'string') {
    const decision = workflowDecision(data.workflow_id, data.awaiting_step as { id?: unknown; status?: unknown } | null, text(data, ''))
    if (decision) return decision
  }
  if (stage && OPEN_IN_APP_STAGES.has(stage)) {
    const href = safeAppLink('/dashboard', origin)
    return agent(text(data, 'I started that in ScholarCal.'), { link: href ? { href, label: 'Open in ScholarCal' } : null })
  }
  return agent(text(data, 'Could you say a bit more about what you want to do?'))
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type AttachmentResult = { ok: true; context: string } | { ok: false; error: string }

/**
 * The hosting platform rejects request bodies over 4.5 MB before the route
 * runs, so all files sent together stay under 4 MB (multipart overhead).
 */
export const MAX_COMPANION_UPLOAD_BYTES = 4 * 1024 * 1024

/** Client-side check before uploading: the server's per-file rules plus the request-size cap. */
export function attachmentProblem(files: Array<Pick<File, 'name' | 'type' | 'size'>>): string | null {
  if (files.length > MAX_CHAT_ATTACHMENTS) return `You can attach up to ${MAX_CHAT_ATTACHMENTS} files at once.`
  for (const file of files) {
    if (!isSupportedChatAttachment(file)) return `${file.name} is not a supported PDF, image, text, CSV, or calendar file.`
    if (file.size > MAX_CHAT_ATTACHMENT_BYTES) return `${file.name} is larger than 8 MB.`
  }
  if (files.reduce((total, file) => total + file.size, 0) > MAX_COMPANION_UPLOAD_BYTES) {
    return 'Files sent together must add up to 4 MB or less.'
  }
  return null
}

export class CompanionAgentClient {
  constructor(
    private readonly fetcher: FetchLike,
    private readonly origin: string,
    private readonly options: {
      timezone?: () => string | undefined
      newId?: () => string
      sessionId?: string
      pollAttempts?: number
      pollIntervalMs?: number
    } = {},
  ) {}

  private newId(): string {
    return this.options.newId ? this.options.newId() : crypto.randomUUID()
  }

  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<{ status: number; data: unknown }> {
    const res = await this.fetcher(path, {
      method: 'POST', signal, cache: 'no-store', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, data: await res.json().catch(() => null) }
  }

  /** Reads attached files into text the assistant can use (POST /api/assistant/attachments). */
  async readAttachments(files: File[], signal?: AbortSignal): Promise<AttachmentResult> {
    const problem = attachmentProblem(files)
    if (problem) return { ok: false, error: problem }
    const form = new FormData()
    for (const file of files) form.append('files', file)
    try {
      const res = await this.fetcher('/api/assistant/attachments', { method: 'POST', body: form, signal, credentials: 'include' })
      const data = await res.json().catch(() => null) as { attachment_context?: unknown; error?: unknown } | null
      if (res.ok && typeof data?.attachment_context === 'string') return { ok: true, context: data.attachment_context }
      return { ok: false, error: typeof data?.error === 'string' ? data.error : 'I could not read that file. Please try another one.' }
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      return { ok: false, error: 'I could not upload that file. Check your connection and try again.' }
    }
  }

  async ask(message: string, history: ChatTurn[], attachmentContext?: string, signal?: AbortSignal): Promise<AssistantTurn> {
    const commandId = this.newId()
    try {
      const { status, data } = await this.post('/api/assistant/schedule', {
        message,
        history: agentHistory(history),
        command_id: commandId,
        ...(this.options.sessionId ? { session_id: this.options.sessionId } : {}),
        ...(attachmentContext ? { attachment_context: attachmentContext } : {}),
        ...(this.options.timezone?.() ? { client_timezone: this.options.timezone!() } : {}),
      }, signal)
      return agentResultTurn(status, data, this.origin, commandId)
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      return { role: 'assistant', kind: 'error', text: 'Could not reach ScholarCal. Check your connection and try again.', actionHref: null, actionLabel: null }
    }
  }

  /** Applies a proposal the agent showed (its Confirm or Schedule anyway button). */
  async confirm(action: AgentConfirmAction, signal?: AbortSignal): Promise<AssistantTurn> {
    try {
      return action.kind === 'workflow' ? await this.confirmWorkflow(action, signal) : await this.confirmIntent(action, signal)
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      return { role: 'assistant', kind: 'error', text: 'Could not reach ScholarCal. Check your connection and try again.', actionHref: null, actionLabel: null }
    }
  }

  /**
   * Cancel stops the whole workflow (never "skip", which would run the steps
   * after it). Returns the line the chat shows, which depends on whether the
   * server confirmed the cancel.
   */
  async decline(action: AgentConfirmAction, signal?: AbortSignal): Promise<string> {
    const unchanged = 'Okay, I left your calendar as it is.'
    if (action.kind !== 'workflow') return unchanged
    try {
      const { status } = await this.post(`/api/assistant/workflow/${encodeURIComponent(action.workflowId)}`, { action: 'cancel' }, signal)
      if (status >= 200 && status < 300) return action.stepId ? 'Okay, I stopped there. Nothing more will be added.' : unchanged
    } catch {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    }
    return 'I could not cancel that. Check your calendar in ScholarCal.'
  }

  private async confirmIntent(action: Extract<AgentConfirmAction, { kind: 'intent' }>, signal?: AbortSignal): Promise<AssistantTurn> {
    const { status, data } = await this.post('/api/assistant/confirm', {
      intent: action.intent,
      command_id: action.commandId,
      ...(action.force ? { force: true } : {}),
      ...(action.availabilityOverride ? { availability_override: true } : {}),
    }, signal)
    const record = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
    if (status === 409 && Array.isArray(record.conflicts) && !action.force) {
      return agent('That time conflicts with something on your calendar. Nothing was scheduled yet.', {
        confirm: { ...action, force: true, label: 'Schedule anyway' },
      })
    }
    if (record.stage === 'availability_unverified' && !action.availabilityOverride) {
      return agent(text(record, 'I could not check every calendar for conflicts. Confirm again to schedule anyway.'), {
        confirm: { ...action, availabilityOverride: true, label: 'Confirm anyway' },
      })
    }
    return agentResultTurn(status, data, this.origin, action.commandId)
  }

  private async confirmWorkflow(action: Extract<AgentConfirmAction, { kind: 'workflow' }>, signal?: AbortSignal): Promise<AssistantTurn> {
    const path = `/api/assistant/workflow/${encodeURIComponent(action.workflowId)}`
    const request = !action.stepId ? { action: 'confirm_all' }
      : action.resolution ? { action: 'resolve_conflict', step_id: action.stepId, resolution: action.resolution }
        : { action: 'confirm', step_id: action.stepId }
    const { status, data } = await this.post(path, request, signal)
    if (status < 200 || status >= 300) return agentResultTurn(status, data, this.origin, action.workflowId)
    const calendar = safeAppLink('/dashboard', this.origin)
    // The server runs the batch in the background; wait a little for its result.
    for (let attempt = 0; attempt < this.pollAttempts; attempt++) {
      await this.sleep(this.pollIntervalMs, signal)
      const res = await this.fetcher(path, { cache: 'no-store', credentials: 'include', signal })
      const body = await res.json().catch(() => null) as { workflow?: { status?: string }; steps?: WorkflowBatchStep[]; awaitingStep?: { id?: string; status?: string } | null } | null
      const state = body?.workflow?.status
      if (state === 'completed') {
        return agent(summarizeCompletedWorkflowBatch(body?.steps ?? []), { link: calendar ? { href: calendar, label: 'Open in calendar' } : null })
      }
      if (state === 'failed' || state === 'cancelled') {
        const failed = (body?.steps ?? []).find((step) => step.status === 'failed') as { error?: unknown } | undefined
        return { role: 'assistant', kind: 'error', text: typeof failed?.error === 'string' ? `That didn't finish: ${failed.error}` : 'That didn\'t finish. Nothing more was added.', actionHref: null, actionLabel: null }
      }
      const paused = body?.awaitingStep
      if (typeof paused?.id === 'string' && !(paused.id === action.stepId && paused.status === (action.resolution ? 'awaiting_conflict_resolution' : 'awaiting_confirmation'))) {
        const next = workflowDecision(action.workflowId, paused)
        if (next) return next
      }
    }
    return agent('I\'m still adding these. They will show up on your calendar shortly.', { link: calendar ? { href: calendar, label: 'Open in calendar' } : null })
  }

  private get pollAttempts(): number { return this.options.pollAttempts ?? 10 }
  private get pollIntervalMs(): number { return this.options.pollIntervalMs ?? 2000 }

  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
      const timer = setTimeout(resolve, ms)
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
    })
  }
}
