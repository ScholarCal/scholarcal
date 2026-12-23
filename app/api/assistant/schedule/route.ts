import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { loadCalendarHealth } from '@/lib/integrations/calendarHealth'
import { needsTiming, pastQuestion, readTiming, searchHours, suggestedTime } from '@/lib/assistant/timeSelection'
import { usageFromChatCompletion } from '@/lib/credits/providerCost'
import { CreditError, type CreditHold, reserveCredits } from '@/lib/credits/live'
// Design principles:
// Direct user request (explicit create intent) → write immediately (no proposal card)
// AI-initiated suggestion (study plan, ambiguous) → propose first
// Code = validate always (conflict check, Zod schema)
// User = force-override on conflict if desired
// Backend = commit always (never client-side writes)

import { isCanvasHelpRequest, answerCanvasHelp } from '@/lib/assistant/canvasHelp'
import { MAX_ASSISTANT_MESSAGE_CHARS, boundAssistantHistory } from '@/lib/assistant/requestContext'
import { withServerConversation } from '@/lib/assistant/chatSessions'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { POST as confirmAssistantSchedule } from '@/app/api/assistant/confirm/route'
import {
  buildChatCompletionModelParams,
  DEFAULT_ASSISTANT_CHAT_MODEL,
  readOpenAIErrorDiagnostic,
} from '@/lib/llm'
import { getMailAgentSenderName } from '@/lib/mail/agentDisclosure'
import { authenticateRequest, type AuthenticatedRequest } from '@/lib/auth/requestAuth'
import { parseScheduleIntent, validateIntentTimes } from '@/lib/scheduling/validate'
import { studyPlanIntentSchema, studyBlocksIntentSchema, draftEmailIntentSchema, sendEmailIntentSchema, workflowIntentSchema, negotiateIntentSchema, webLookupIntentSchema, answerIntentSchema, isDirectWrite, MAX_WORKFLOW_STEPS } from '@/lib/scheduling/schema'
import { AnswerComposer } from '@/lib/assistant/search/AnswerComposer'
import { AssistantEventCreationPolicy } from '@/lib/assistant/AssistantEventCreationPolicy'
import { AssistantReminderPolicy } from '@/lib/assistant/AssistantReminderPolicy'
import { normalizeReminderSchedule } from '@/lib/notifications/reminderQueue'
import { CachedWebLookupProvider } from '@/lib/assistant/search/CachedWebLookupProvider'
import { OpenAiWebLookupProvider } from '@/lib/assistant/search/OpenAiWebLookupProvider'
import { SearchTriggerPolicy } from '@/lib/assistant/search/SearchTriggerPolicy'
import type { WebLookupProvider } from '@/lib/assistant/search/WebLookupProvider'
import { createClarificationContract, getLatestPendingClarificationContract, resolveClarificationContract } from '@/lib/assistant/clarificationContracts'
import { stripUiMechanicLeakage } from '@/lib/assistant/uiLeakageGuard'
import { formatAssistantEvents } from '@/lib/assistant/eventContext/formatEvents'
import { createAssistantEventGatherer } from '@/lib/assistant/eventContext/selectors'
import { SupabaseAssistantEventReader } from '@/lib/assistant/eventContext/supabaseEventReader'
import {
  buildBookingContactClarificationMessage,
  buildBookingContractResolutionPayload,
  buildBookingDurationClarificationMessage,
  buildBookingPreferredWindowClarificationMessage,
  normalizeBookingIntent,
  resolveBookingIntentFromContract,
} from '@/lib/assistant/bookingClarifications'
import { NegotiationEngine } from '@/lib/agent/negotiator'
import { createWorkflow, runWorkflow } from '@/lib/workflows/orchestrator'
import { enqueueWorkflowDispatch } from '@/lib/workflows/dispatchQueue'
import { describePausedWorkflow, looksLikeWorkflowConflictQuestion } from '@/lib/workflows/statusMessages'
import { generateStudyBlocks, DEFAULT_PREFERENCES } from '@/lib/planning/studyPlanner'
import { assignSubjectsToStudyBlocks, buildStudyBlocksClarificationMessage, inferStudyBlocksIntentFromMessage, resolveStudyBlocksIntentFromClarification, resolveStudyBlocksIntentFromContract, subjectsFromTasks } from '@/lib/planning/studyBlocks'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { applyMeetingLinkFlags, requestedConferencingType } from '@/lib/scheduling/conferencingIntent'
import { resolveContact } from '@/lib/contacts/resolve'
import type { ConferencingResult } from '@/lib/integrations/types'
import { queryMemory, extractMemorableInsights, storeMemory } from '@/lib/memory/rag'
import {
  ATTACHMENT_REFERENCE_SYSTEM_GUARD,
  MAX_ASSISTANT_ATTACHMENT_CONTEXT_CHARS,
  buildAttachmentAwareModelMessage,
} from '@/lib/assistant/attachmentExtraction'
import { computeWeightedReport } from '@/lib/study/tracker'
import type { Course, Session } from '@/lib/study/tracker'
import { buildMcpToolCatalog, formatMcpToolCatalog } from '@/lib/mcp/dispatch'
import { buildScheduleSystemPrompt } from '@/lib/assistant/schedulePrompt'
import type { NormalizedModelReply } from '@/lib/assistant/replyNormalizer/replyNormalizer'
import { createScheduleIntentFormChecker, createScheduleReplyNormalizer } from '@/lib/assistant/replyNormalizer/scheduleReplyNormalizer'
import {
  ClarificationReplyComposer,
  ScholarCalVoice,
  claimsUnverifiedCommit,
  missingDetailsFrom,
  type MissingDetail,
} from '@/lib/assistant/conversationalReply'
import { NIGHT, resolveRequestedTimeFrame, SpreadTimeOptionStrategy, statedClockTimes, timeFrameText } from '@/lib/assistant/timeOptions'
import { ACTIVE_EVENT_FILTER } from '@/lib/assistant/relevantEvents'
import { scopeOwnerCommitmentRead } from '@/lib/assistant/ownerCommitments'
import {
  reserveWeeklyFeatureUsage,
  upstreamUsageAttemptKey,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'
import { safelyRefundWeeklyFeatureUsage } from '@/lib/billing/weeklyEntitlementsServer'
import { meterAiScheduling } from '@/lib/credits/meterCheckpoints'
import { expandCoreRecurrence } from '@/lib/scheduling/recurrence'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
import { STATUS_INSTRUCTION, statusResponse } from '@/lib/a2a/statusChoices'
import { clashChoices } from '@/lib/scheduling/clashChoices'
import { batchStepWindow, describeBatchConflicts, findBatchProposalConflicts } from '@/lib/scheduling/batchProposalConflicts'
import {
  acceptModelConflictOverride,
  buildConflictOverrideRecord,
  conflictsForStep,
  isConflictProposalTurn,
  lastAssistantTurn,
  stripServerOnlyStepParams,
  withConflictOverride,
} from '@/lib/scheduling/conflictOverride'
import {
  approveBatchConflictOverride,
  findPendingConflictProposal,
  startPlannedBatch,
} from '@/lib/workflows/batchConflictOverride'
import { findFreeWindows } from '@/lib/scheduling/freeWindows'
import { AssistantFreeTimeFinder, allFreeWindows } from '@/lib/assistant/freeTime/freeTimeFinder'
import { CombinedBusySpanSource, OptionalBusySpanSource, QueryBusySpanSource } from '@/lib/assistant/freeTime/busySources'
import { formatFreeTime } from '@/lib/assistant/freeTime/formatFreeTime'
import type { FreeTimeSection } from '@/lib/assistant/freeTime/types'
import { createConnectedReader, outsideSync } from '@/lib/assistant/eventContext/liveConnected'
import { CombinedAssistantEventReader } from '@/lib/assistant/eventContext/connectedCalendarReader'
import { openRequestUserTurns, withOpenRequestContext } from '@/lib/assistant/openRequest'
import { confirmCreatedEvent } from '@/lib/assistant/createConfirmation'
import {
  inferMultiEventWorkflowFromMessage,
  maskQuotedSpans,
  splitSchedulingSegments,
  type DeterministicMultiEventWorkflow,
} from '@/lib/scheduling/multiEventMessage'
import { getTimezoneOffsetMinutes } from '@/lib/utils/timezone'
import {
  DEFAULT_SCHEDULING_PREFERENCES,
  bufferMinutesFromRules,
  resolveSchedulingPreferences,
  type SchedulingPreferences,
} from '@/lib/scheduling/schedulingPreferences'
import { createProviderReplicas, resolveCalendarDestinations } from '@/lib/scheduling/providerDestinations'
import {
  claimEventCommand,
  failEventCommand,
  findAnyCompletedEventCommand,
  findCompletedEventCommand,
} from '@/lib/scheduling/eventCommands'
import {
  DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS,
  findConflictAlternative,
} from '@/lib/scheduling/conflictAlternatives'
import {
  applyExplicitProviderTargetOverride,
  explicitlyAuthorizesImmediateProviderUpdate,
} from '@/lib/scheduling/providerTargetIntent'
import { listAccessibleSharedCalendars, type AccessibleSharedCalendar } from '@/lib/sharedCalendars/access'
import {
  formatAssistantCalendarContext,
  type AssistantCalendarResolution,
} from '@/lib/sharedCalendars/assistantDestination'
import { resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'
import { AssistantCalendarConversationPolicy } from '@/lib/sharedCalendars/assistantDestinationClarification'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import { buildTaskDeadlineContext, type DeadlineContextTask } from '@/lib/assistant/taskDeadlineContext'

// Required because the study-plan and direct-write paths read session cookies
export const dynamic = 'force-dynamic'

type HistoryMessage = { role: 'user' | 'assistant'; content: string }

const MAX_SCHEDULE_BODY_BYTES = 256 * 1024
const MAX_USER_RULES = 20
const MAX_USER_RULE_CHARS = 1_000
const MAX_USER_RULES_TOTAL_CHARS = 12_000
const MAX_STORED_HISTORY_ITEM_CHARS = MAX_ASSISTANT_MESSAGE_CHARS
const MAX_STORED_HISTORY_TOTAL_CHARS = 32_000
const MAX_RAG_CONTEXT_CHARS = 32_000
const MAX_MCP_CATALOG_CHARS = 16_000
// Kept as one name for minimal churn at call sites, but sourced from the
// schema's own step cap so the Zod validation and this route-level guard
// can never drift out of sync again (see MAX_WORKFLOW_STEPS for why that
// mattered).
const MAX_EVENTS_PER_REQUEST = MAX_WORKFLOW_STEPS

function oversizedProposalResponse(parsed: unknown) {
  const proposal = parsed as { action?: unknown; steps?: unknown; preferred_events?: unknown } | null
  const items = proposal?.action === 'workflow' ? proposal.steps
    : proposal?.action === 'ask_clarification' ? proposal.preferred_events : null
  if (Array.isArray(items) && items.length > MAX_EVENTS_PER_REQUEST) {
    const explanation = `That's ${items.length} items. I can schedule up to ${MAX_EVENTS_PER_REQUEST} events per request. Would you like to split this into smaller batches?`
    return NextResponse.json({
      stage: 'clarification', code: 'EVENT_BATCH_LIMIT', error: explanation, assistant_message: explanation,
      requested: items.length, limit: MAX_EVENTS_PER_REQUEST,
    }, { status: 429 })
  }
  return null
}

// Booking clarification contracts (booking_contact/booking_duration/booking_preferred_window)
// are meant to be answered on the very next turn. A short TTL keeps a stale
// question from a finished/abandoned conversation (e.g. "who's dinner with?")
// from being silently re-applied to an unrelated later request.
const BOOKING_CLARIFICATION_TTL_MS = 10 * 60 * 1000

/** Deterministic yes/no read of a short reply to a pending confirmation prompt. */
function resolveYesNo(message: string): 'yes' | 'no' | null {
  const normalized = message.trim().toLowerCase()
  if (/^(yes|yep|yeah|yup|sure|please do|go ahead|send it|do it|confirmed?|ok(ay)?)\b/.test(normalized)) return 'yes'
  if (/^(no|nope|nah|don'?t|do not|cancel|skip)\b/.test(normalized)) return 'no'
  return null
}

/** Validate an IANA timezone string without allowing arbitrary code. */
function isValidIANA(tz: string): boolean {
  if (typeof tz !== 'string' || tz.length > 64) return false
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function scopeAssistantEventRead(
  query: any,
  userId: string,
  calendars: AccessibleSharedCalendar[],
) {
  const sharedIds = calendars.map((calendar) => calendar.id)
  return sharedIds.length > 0
    ? query.or(`user_id.eq.${userId},shared_calendar_id.in.(${sharedIds.join(',')})`)
    : query.eq('user_id', userId)
}

const scheduleRequestSchema = z.object({
  message: z.string().trim().min(1).max(MAX_ASSISTANT_MESSAGE_CHARS),
  attachment_context: z.string().trim().max(MAX_ASSISTANT_ATTACHMENT_CONTEXT_CHARS).optional(),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(MAX_ASSISTANT_MESSAGE_CHARS),
  }).strict()).max(24).optional().default([]),
  session_id: z.string().uuid().optional(),
  command_id: z.string().uuid().optional(),
  jarvis_mode: z.boolean().optional().default(false),
  // Browser timezone sent by the client as a fast-path for new sessions before
  // ClientLayout has had a chance to sync Intl.DateTimeFormat().resolvedOptions().timeZone
  // to the user_settings table. The DB value always wins when present.
  client_timezone: z.string().max(64).optional(),
}).strict()

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_HISTORY_ITEMS = 24

// Repair recoverable client-payload drift (oversized or partially-empty history,
// legacy non-UUID session ids) before schema validation so a
// long-running conversation never surfaces a raw 400 in the chat.
function normalizeScheduleRequestBody(decodedBody: unknown): unknown {
  if (typeof decodedBody !== 'object' || decodedBody === null || Array.isArray(decodedBody)) return decodedBody
  const body = { ...(decodedBody as Record<string, unknown>) }
  if (typeof body.attachment_context === 'string') {
    body.attachment_context = body.attachment_context.slice(0, MAX_ASSISTANT_ATTACHMENT_CONTEXT_CHARS)
  }
  if (Array.isArray(body.history)) {
    body.history = boundAssistantHistory(body.history
      .flatMap((item) => {
        if (typeof item !== 'object' || item === null) return []
        const { role, content } = item as { role?: unknown; content?: unknown }
        if (role !== 'user' && role !== 'assistant') return []
        if (typeof content !== 'string' || content.trim().length === 0) return []
        return [{ role, content } satisfies HistoryMessage]
      })
      .slice(-MAX_HISTORY_ITEMS))
  }
  if (typeof body.session_id === 'string' && !UUID_PATTERN.test(body.session_id)) {
    delete body.session_id
  }
  return body
}

async function isImmediateProviderUpdateEligible(
  supabase: AuthenticatedRequest['supabase'],
  userId: string,
  eventId: string,
): Promise<boolean> {
  const { data, error } = await (supabase as any)
    .from('user_events')
    .select('id,source,status,is_recurring,recurrence_rule,parent_event_id')
    .eq('id', eventId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error || !data) return false
  if (data.is_recurring === true || Boolean(data.recurrence_rule) || Boolean(data.parent_event_id)) return false
  if (['canceled', 'cancelled', 'completed'].includes(String(data.status ?? '').toLowerCase())) return false
  return !['canvas', 'external', 'google', 'microsoft'].includes(
    String(data.source ?? '').toLowerCase(),
  )
}

async function commitExplicitProviderUpdate(
  request: Request,
  intent: ReturnType<typeof parseScheduleIntent>,
  commandId: string,
) {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  const authorization = request.headers.get('authorization')
  if (authorization) headers.set('Authorization', authorization)
  const cookie = request.headers.get('cookie')
  if (cookie) headers.set('Cookie', cookie)

  const response = await confirmAssistantSchedule(new Request(
    new URL('/api/assistant/confirm', request.url),
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ intent, command_id: commandId }),
    },
  ))
  if (!response.ok) return response

  const confirmed = await response.json()
  const event = confirmed?.event && typeof confirmed.event === 'object'
    ? confirmed.event as Record<string, unknown>
    : null
  return NextResponse.json({
    ...confirmed,
    eventId: confirmed?.receipt?.event_id ?? event?.id,
    assistant_message: confirmed?.message ?? 'The calendar update was committed.',
    normalized: event ? {
      title: event.title,
      start_time_iso: event.start_time,
      end_time_iso: event.end_time,
    } : undefined,
    explicit_destination_authorized: true,
  }, { status: response.status })
}

const DIRECT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

function getOpenAIBaseUrl(_systemPrompt: string, _history: HistoryMessage[], _message: string): string {
  // Always use direct OpenAI for the schedule route — Nyquest proxy can strip
  // the JSON format instruction from the system prompt, causing plain-text responses.
  return DIRECT_OPENAI_BASE_URL
}

function getNyquestSafetyHeaders(baseUrl: string): Record<string, string> {
  // Keep global Nyquest defaults aggressive for other routes.
  // For scheduling, apply safer request-level overrides.
  if (baseUrl === DIRECT_OPENAI_BASE_URL) return {}

  return {
    'X-Nyquest-Level': process.env.NYQUEST_SCHEDULE_LEVEL ?? '0.5',
    'X-Nyquest-Context-Optimization': 'false',
    'X-Nyquest-Normalize': 'true',
    'X-Nyquest-Inject-Boundaries': 'true',
  }
}

async function triggerWorkflowProcessor(request: Request) {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return

  const dispatchUrl = new URL('/api/assistant/workflow/process', request.url)
  void fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ limit: 5 }),
  }).catch(() => { })
}

function buildConfirmMessage(
  normalized: { title: string; start_time: string },
  conferencing: ConferencingResult
): string {
  const base = `"${normalized.title}" added to your calendar.`

  if (conferencing.type === 'meet' && conferencing.status === 'success' && conferencing.conferenceLink) {
    return `${base} Google Meet link created.`
  }
  if (conferencing.type === 'meet' && conferencing.status === 'pending') {
    return `${base} Meet link is being generated.`
  }
  if (conferencing.type === 'meet' && conferencing.status === 'failed') {
    return `${base} (Meet link could not be created — ${conferencing.error})`
  }
  if (conferencing.type === 'teams' && conferencing.status === 'success' && conferencing.conferenceLink) {
    return `${base} Teams meeting link created.`
  }
  if (conferencing.type === 'teams' && conferencing.status === 'failed') {
    return `${base} (Teams link could not be created — ${conferencing.error})`
  }
  if (conferencing.type === 'zoom' && conferencing.status === 'failed') {
    return `${base} (Zoom link could not be created — ${conferencing.error})`
  }
  return base
}

function safeUncommittedMessage(candidate: string, fallback: string): string {
  const normalized = candidate.trim()
  if (!normalized) return fallback
  // AST-008: only a claim that a write already happened is replaced. A question
  // or an offer that merely says "set" or "schedule" is the assistant talking.
  if (claimsUnverifiedCommit(normalized)) return fallback
  return normalized
}

// AST-008 / AST-009: how the assistant answers a request it cannot schedule yet.
const clarificationComposer = new ClarificationReplyComposer(new SpreadTimeOptionStrategy(), new ScholarCalVoice())

function clarificationPayload(input: {
  message: string
  history?: HistoryMessage[]
  modelMessage?: string
  modelTimeOptions?: unknown
  missing: readonly MissingDetail[]
  subject?: string | null
  targetDate?: string | null
  windows?: ReturnType<typeof findFreeWindows>
  timezone?: string
}): { stage: 'clarification'; assistant_message: string; time_options?: unknown[] } {
  // "and cancel higgsfield too" inherits "tonight" from the request before it.
  const previousUserTurn = [...(input.history ?? [])].reverse().find((turn) => turn.role === 'user')?.content ?? ''
  const requestText = timeFrameText(input.message, previousUserTurn)
  const reply = clarificationComposer.compose({
    modelMessage: input.modelMessage ?? '',
    modelTimeOptions: input.modelTimeOptions,
    missing: input.missing,
    requestText,
    subject: input.subject ?? null,
    targetDate: input.targetDate ?? null,
    windows: input.windows ?? [],
    // A clock time the owner already gave is not replaced with other times.
    statedClockTimes: statedClockTimes(input.message),
    timezone: input.timezone ?? 'UTC',
    now: new Date(),
  })
  return {
    stage: 'clarification',
    assistant_message: reply.assistant_message,
    ...(reply.time_options.length > 0 ? { time_options: reply.time_options } : {}),
  }
}

// AST-012: every model reply is read through the normalizer, which repairs the
// common breakages (code fences, chatter, trailing commas, a reply cut off
// halfway) without a model call and reports what it repaired.
const replyNormalizer = createScheduleReplyNormalizer()
const intentFormChecker = createScheduleIntentFormChecker()

/**
 * AST-012: what a create is still missing after the form check, in the owner's
 * terms. Only blanks the owner can fill in ("which day?"); a field in a wrong
 * format is not something to ask them about.
 */
function missingCreateDetails(parsed: unknown): MissingDetail[] {
  const { check } = intentFormChecker.check(parsed)
  if (check.status !== 'invalid' || check.action !== 'create') return []
  const blanks = check.problems
    .filter((problem) => problem.problem === 'missing')
    .map((problem) => problem.field.split('.').pop())
  // The schema checks the two clock times together and reports them on the
  // event, so a timed create with no start is a blank time.
  const event = (parsed as { event?: { start_time?: unknown } } | null)?.event
  const noStart = check.problems.some((problem) => problem.problem === 'rule' && problem.field === 'event')
    && typeof event?.start_time !== 'string'
  return missingDetailsFrom(noStart ? [...blanks, 'start_time'] : blanks).filter((detail) => detail !== 'other')
}

function readModelReply(content: string): NormalizedModelReply {
  const reply = replyNormalizer.normalize(content)
  if (reply.repairs.length > 0) {
    // Repair names only: the reply text itself is never logged.
    console.warn('[schedule.llm]', { category: 'reply_repaired', repairs: reply.repairs })
  }
  const { intentCheck } = reply
  if (intentCheck.fieldRepairs.length > 0 || intentCheck.status === 'invalid') {
    // Field and repair names only, never what the model wrote in them.
    console.warn('[schedule.llm]', {
      category: 'intent_form',
      status: intentCheck.status,
      action: intentCheck.action,
      fieldRepairs: intentCheck.fieldRepairs,
      problems: intentCheck.problems,
    })
  }
  return reply
}

// Search is composed here, once per server instance, so the TTL cache survives
// between requests and a repeated question does not pay twice. The route below
// only ever sees the WebLookupProvider interface — swapping OpenAI's hosted
// search for another provider is a new class and this one line.
const webLookupProvider: WebLookupProvider = new CachedWebLookupProvider(new OpenAiWebLookupProvider())
const searchTriggerPolicy = new SearchTriggerPolicy()
const answerComposer = new AnswerComposer()

// After a web_lookup intent is resolved, re-run the same prompt with the
// looked-up content attached so the model can produce a real, actionable
// intent instead of just reporting what it found. Capped at one round-trip
// by the caller (this function is only ever invoked once per request).
//
// `allowAnswer` decides what counts as a real intent. For a one-off question
// ("when is Avengers: Doomsday out?") a calendar write is the wrong outcome, so
// the model is told it may answer instead; the composer is the fallback if it
// still returns nothing usable, because we already have the fact in hand and
// apologising for it would be absurd.
async function performWebLookupEnrichment(input: {
  query: string
  systemPrompt: string
  history: HistoryMessage[]
  message: string
  baseUrl: string
  nyquestHeaders: Record<string, string>
  allowAnswer: boolean
}): Promise<{ assistantMessage: string; parsed: unknown }> {
  const lookup = await webLookupProvider.lookup(input.query)
  if (!lookup.ok) {
    return {
      assistantMessage: `I tried to look that up but couldn't (${lookup.error}). Could you share the details directly?`,
      parsed: null,
    }
  }

  // We already hold the fact the user asked for. Apologising because the
  // follow-up call misbehaved would throw away the one thing that worked, so on
  // a question turn the composed lookup is the fallback instead.
  const giveUp = (apology: string): { assistantMessage: string; parsed: unknown } => {
    const composed = input.allowAnswer ? answerComposer.compose(lookup) : null
    if (composed) return { assistantMessage: composed.text, parsed: composed }
    return { assistantMessage: apology, parsed: null }
  }

  try {
    const res = await fetch(`${input.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        ...input.nyquestHeaders,
      },
      body: JSON.stringify({
        ...buildChatCompletionModelParams({
          model: DEFAULT_ASSISTANT_CHAT_MODEL,
          temperature: 0.1,
          reasoning_effort: 'low',
          json: true,
        }),
        messages: [
          { role: 'system', content: input.systemPrompt },
          ...input.history,
          { role: 'user', content: input.message },
          {
            role: 'system',
            content: `WEB LOOKUP RESULT for "${input.query}":\n${lookup.content}\n\n`
              + 'Use this to answer the user\'s request now with a real intent — do not request another web_lookup unless this result is truly insufficient.\n'
              + 'CITE WHAT YOU FOUND: any fact taken from this result must be stated in assistant_message together with its source, e.g. "Avengers: Doomsday releases December 18, 2026 (marvel.com)". Never present a looked-up fact as something you already knew.\n'
              + (input.allowAnswer
                ? 'The user asked a question rather than asking you to change their calendar. Use the "answer" intent and do NOT create, update or cancel anything. If a follow-up would naturally be scheduled, you may offer it in assistant_message, but schedule nothing until they ask.'
                : 'The user asked you to change their calendar, so finish that request with the appropriate scheduling intent — an "answer" is not enough here.'),
          },
        ],
      }),
      signal: AbortSignal.timeout(75_000),
    })

    if (!res.ok) {
      return giveUp('I looked that up but ran into an issue finishing the request. Could you try again?')
    }

    const ai = await res.json()
    const content = ai?.choices?.[0]?.message?.content ?? ''
    const reply = readModelReply(content)
    if (reply.intent === null) {
      return giveUp('I looked that up but couldn\'t turn it into a schedulable action. Could you tell me the specifics directly?')
    }
    const assistantMessage = reply.assistantMessage
    const parsed = reply.intent

    if (input.allowAnswer) {
      const enforced = answerComposer.coerceToAnswer({ parsed, assistantMessage, lookup })
      if (enforced) return { assistantMessage: enforced.text, parsed: enforced }
    }

    return { assistantMessage, parsed }
  } catch {
    return giveUp('I looked that up but the follow-up request timed out. Please try again.')
  }
}

function needsTimeClarification(message: string): boolean {
  const normalized = message.trim()
  if (!normalized) return false
  if (!/\b(?:schedule|create|add|book|set up|make|plan|remind(?:er| me)?|review|quiz|exam|policy|meeting|appointment|deadline|project|task|session)\b/i.test(normalized)) return false
  if (/\ball[-\s]?day\b/i.test(normalized)) return false
  const hasDateCue = /\b(?:today|tomorrow|tonight|this\s+(?:week|month|year)|next\s+(?:week|month|year)|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}(?:st|nd|rd|th)(?:\s+of\s+(?:this|next)\s+month)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|ember|ober|ember)?\b)/i.test(normalized)
  const hasTimeCue = /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?)|\d{1,2}(?:am|pm)|noon|midnight|morning|afternoon|evening|night|tonight)\b/i.test(normalized)
  return hasDateCue && !hasTimeCue
}

function hasExplicitClockTime(message: string): boolean {
  return /\b(?:\d{1,2}:\d{2}|\d{1,2}\s*(?:a\.?m\.?|p\.?m\.?)|\d{1,2}(?:am|pm)|noon|midnight)\b/i.test(message)
}

function ownerStatedClockTimes(message: string, history: HistoryMessage[] = []): boolean {
  if (hasExplicitClockTime(message)) return true
  // A clarification answer ("that one is today October 19.") carries no clock
  // time of its own, but the times it completes were stated by the owner in
  // the request a turn or two earlier. Those are not inferred times. Times
  // from an earlier, already-answered request are not part of this one.
  return openRequestUserTurns(history).some((item) => hasExplicitClockTime(item.content))
}

function shouldDeferForBatchConfirmation(
  message: string,
  steps: Array<{ action: string }>,
  history: HistoryMessage[] = [],
): boolean {
  // A scheduling verb says what the user wants, but it does not mean they have
  // approved times that ScholarCal inferred for them. Only an unmistakable
  // "do it now" instruction skips the one-shot batch preview.
  const explicitlyApprovedInferredTimes = /\b(?:go ahead|do it|add (?:all of )?(?:them|these)(?: now)?|book (?:all of )?(?:them|these)(?: now)?|schedule (?:all of )?(?:them|these) now|put (?:all of )?(?:them|these) on my calendar)\b|\b(?:schedule|add|book|put|keep) (?:it|them|these|this|that|those|both|all(?: of them)?) anyway\b/i.test(message)
  return steps.filter((step) => step.action === 'create_event').length > 1
    && !ownerStatedClockTimes(message, history)
    && !explicitlyApprovedInferredTimes
}

function completedWorkflowMessage(
  steps: Array<{ action?: string; status?: string; params?: Record<string, unknown> | null }>,
  requestMessage = '',
) {
  const titles = steps
    .filter((step) => step.action === 'create_event' && step.status === 'completed')
    .flatMap((step) => typeof step.params?.title === 'string' ? [step.params.title] : [])
  if (titles.length === 0) return 'The schedule was processed. Review the receipts for details.'
  if (titles.length === 1) return `Done — “${titles[0]}” is on your calendar. Would you like me to add a reminder?`
  const preview = titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')}, and ${titles.length - 3} more`
  const contactMatch = requestMessage.match(/\bfor\s+([a-z][a-z'’-]{1,30})(?=\s+(?:on|at|this|next|today|tomorrow)\b|[,.]|$)/i)
  const contact = contactMatch?.[1]
    ? contactMatch[1][0].toUpperCase() + contactMatch[1].slice(1)
    : null
  return contact
    ? `Done — your ${titles.length} appointments with ${contact} are set: ${preview}. Would you like me to add reminders?`
    : `Done — ${titles.length} calendar items are set: ${preview}. Would you like me to add reminders?`
}

function displayProposalDate(value: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00Z`)
    : null
  if (!parsed || Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(parsed)
}

function displayProposalTime(value: string): string {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return value
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return value
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)))
}

function proposalDurationMinutes(step: { params: Record<string, unknown> }): number | null {
  if (typeof step.params.start_time !== 'string' || typeof step.params.end_time !== 'string') return null
  const start = /^(\d{2}):(\d{2})$/.exec(step.params.start_time)
  const end = /^(\d{2}):(\d{2})$/.exec(step.params.end_time)
  if (!start || !end) return null
  const startMinutes = Number(start[1]) * 60 + Number(start[2])
  const endMinutes = Number(end[1]) * 60 + Number(end[2])
  return endMinutes > startMinutes ? endMinutes - startMinutes : null
}

function batchProposalMessage(
  steps: Array<{ action: string; params: Record<string, unknown> }>,
  options: { conflictSummary?: string; overlapApproved?: boolean } = {},
): string {
  const events = steps
    .filter((step) => step.action === 'create_event')
    .map((step) => {
      const title = typeof step.params.title === 'string' ? step.params.title : 'Calendar item'
      const date = typeof step.params.date === 'string' ? step.params.date : 'an available day'
      const start = typeof step.params.start_time === 'string' ? step.params.start_time : null
      const end = typeof step.params.end_time === 'string' ? step.params.end_time : null
      return `• ${title} — ${displayProposalDate(date)}${step.params.end_date && step.params.end_date !== date ? ` through ${step.params.end_date}` : ''}${start && end ? `, ${displayProposalTime(start)}–${displayProposalTime(end)}` : ' (all day)'}`
    })

  // Both conflict templates keep the phrase "clash… with your calendar": the
  // server recognises its own clash reply by it (isConflictProposalTurn).
  if (options.conflictSummary && options.overlapApproved) {
    const confirmLine = events.length === 1 ? 'Confirm once and I’ll add it.' : `Confirm once and I’ll add all ${events.length} items.`
    return `I prepared this schedule. You said overlapping is fine, so I kept these times even though they clash with your calendar:\n${events.join('\n')}\n\n${options.conflictSummary}\n\n${confirmLine}`
  }
  if (options.conflictSummary) {
    return `I prepared this schedule, but it clashes with your calendar:\n${events.join('\n')}\n\n${options.conflictSummary}\n\nNothing has been added yet. Schedule it anyway to add it as shown, or tell me a different time.`
  }

  return events.length > 0
    ? `I found open time and prepared this schedule:\n${events.join('\n')}\n\nConfirm once and I’ll add all ${events.length} items.`
    : 'I prepared a conflict-free schedule. Confirm once and I’ll add every item.'
}

function taskBatchSegments(message: string): string[] {
  const withoutPreamble = message
    .replace(/^.*?\b(?:schedule|plan)\s+(?:a\s+)?(?:few|couple|some)\s+(?:things|tasks)\s*[:,;-]?\s*/i, '')
  return splitSchedulingSegments(withoutPreamble)
    .map((segment) => segment
      .replace(/^(?:i\s+)?(?:need|want|have)\s+to\s+/i, '')
      .replace(/^remember\s+to\s+/i, '')
      .replace(/^work\s+on\s+/i, 'Work on ')
      .replace(/\b(?:on|by|before)\s+(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$/i, '')
      .replace(/[.?!]+$/g, '')
      .trim())
    .filter((segment) => segment.length >= 3 && !/^(?:a\s+)?(?:few|couple|some)\s+(?:things|tasks)$/i.test(segment))
}

// The comma/"and"-based split in taskBatchSegments() is built for a short,
// flat list of independent errands ("sign X, work on Y, and pack Z"). Run
// against a long narrative message instead, it shreds multi-word proper
// nouns and connective asides into garbage fragments (e.g. "Crime and
// Punishment by Dostoyevsky" -> "crime" + "punishment by dostoyevsky"; "in
// addition to that" surviving as its own fake task). A bare one-word
// fragment, or far more segments than "a few things" implies, means the
// split is unreliable — better to fall through to the LLM's own judgment
// (including a real ask_clarification) than commit a mangled schedule.
const MAX_RELIABLE_TASK_BATCH_SEGMENTS = 6

function hasUnreliableTaskSegmentation(segments: string[]): boolean {
  if (segments.length > MAX_RELIABLE_TASK_BATCH_SEGMENTS) return true
  return segments.some((segment) => segment.trim().split(/\s+/).filter(Boolean).length < 2)
}

function looksLikeTaskBatchForAutoPlacement(message: string): boolean {
  const hasBatchPreamble = /\b(?:schedule|plan)\s+(?:a\s+)?(?:few|couple|some|several)\s+(?:things|tasks)\b/i.test(message)
    || /\b(?:few|couple|some|several)\s+(?:things|tasks)\s+(?:to\s+do|to\s+schedule)\b/i.test(message)
  if (hasBatchPreamble) return true

  const connectors = maskQuotedSpans(message).masked.match(/(?:,|;|\band\b|\balso\b|\bthen\b)/gi)?.length ?? 0
  const taskVerbs = message.match(/\b(?:sign|finish|complete|work\s+on|study|pack|call|email|submit|review|practice|prepare)\b/gi)?.length ?? 0
  return connectors >= 2 && taskVerbs >= 2
}

function defaultTaskDurationMinutes(task: string): number {
  if (/\b(?:homework|study|assignment|coursework|focus)\b/i.test(task)) return 90
  if (/\b(?:sign|policy|form|paperwork|call|email)\b/i.test(task)) return 30
  return 60
}

function titleForTask(task: string): string {
  return task
    .replace(/^(?:work\s+on|finish|complete)\s+/i, '')
    .replace(/\bmy\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase())
    .slice(0, 80)
}

function localDateAndTime(instant: Date, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  }
}

function deterministicTaskBatch(
  message: string,
  windows: ReturnType<typeof findFreeWindows>,
  timezone: string,
  urgentTaskTitles: string[] = [],
): DeterministicMultiEventWorkflow | null {
  if (!looksLikeTaskBatchForAutoPlacement(message)) return null
  const parsedTasks = taskBatchSegments(message)
  if (hasUnreliableTaskSegmentation(parsedTasks)) return null
  const hasTripDeadline = /\btrip\b[^.!?]*\b(?:on|by|before)\s+(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(message)
  const urgencyScore = (task: string) => {
    const normalized = task.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    return urgentTaskTitles.some((title) => {
      const normalizedTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
      return normalized.includes(normalizedTitle) || normalizedTitle.includes(normalized)
    }) ? 0 : 1
  }
  const tasks = [...parsedTasks].sort((left, right) => {
    const urgencyDifference = urgencyScore(left) - urgencyScore(right)
    if (urgencyDifference !== 0) return urgencyDifference
    if (hasTripDeadline) return Number(!/\bpack\b/i.test(left)) - Number(!/\bpack\b/i.test(right))
    return parsedTasks.indexOf(left) - parsedTasks.indexOf(right)
  })
  if (tasks.length < 2 || windows.length === 0) return null

  const steps: DeterministicMultiEventWorkflow['steps'] = []
  let windowIndex = 0
  let cursorMs = new Date(windows[0].start).getTime()
  for (const task of tasks) {
    const durationMinutes = defaultTaskDurationMinutes(task)
    while (windowIndex < windows.length) {
      const window = windows[windowIndex]
      cursorMs = Math.max(cursorMs, new Date(window.start).getTime())
      const candidateEndMs = cursorMs + durationMinutes * 60_000
      if (candidateEndMs <= new Date(window.end).getTime()) {
        const start = localDateAndTime(new Date(cursorMs), timezone)
        const end = localDateAndTime(new Date(candidateEndMs), timezone)
        steps.push({
          action: 'create_event',
          params: {
            title: titleForTask(task),
            date: start.date,
            start_time: start.time,
            end_time: end.time,
            timezone,
          },
        })
        cursorMs = candidateEndMs
        break
      }
      windowIndex += 1
      if (windowIndex < windows.length) cursorMs = new Date(windows[windowIndex].start).getTime()
    }
  }

  return steps.length === tasks.length ? { action: 'workflow', steps } : null
}

function looksLikeMultiItemSchedulingRequest(message: string): boolean {
  const dateCueMatches = message.match(/\b(?:today|tomorrow|tonight|this\s+(?:week|month|year)|next\s+(?:week|month|year)|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}(?:st|nd|rd|th)(?:\s+of\s+(?:this|next)\s+month)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|ember|ober|ember)?)\b/gi) ?? []
  const segments = splitSchedulingSegments(message)
    .map((segment) => segment.trim())
    .filter(Boolean)

  const actionableSegments = segments.filter((segment) => /\b(?:schedule|create|add|book|set up|make|plan|remind(?:er| me)?|review|quiz|exam|policy|meeting|appointment|deadline|project|task|session)\b/i.test(segment))
  return dateCueMatches.length >= 2 && actionableSegments.length >= 2
}

function replaceEmailSignaturePlaceholder(body: string, senderName: string | null): string {
  if (!senderName?.trim()) return body
  return body.replace(/\[Your name\]/gi, senderName.trim())
}

function buildStudyBlocksDeadline(todayIsoDate: string): Date {
  return new Date(`${todayIsoDate}T23:59:59Z`)
}

type StudyTaskForSubjects = Parameters<typeof subjectsFromTasks>[0][number]

function isStudyBlocksAction(value: unknown): value is Record<string, unknown> & { action: 'study_blocks' } {
  return typeof value === 'object'
    && value !== null
    && (value as { action?: unknown }).action === 'study_blocks'
}

function studyBlocksNeedTaskSubjects(intent: Record<string, unknown>): boolean {
  return !Array.isArray(intent.subjects)
    || intent.subjects.filter((subject) => typeof subject === 'string' && subject.trim().length > 0).length === 0
}

function getStudyBlocksSubjectLimit(intent: Record<string, unknown>): number | null {
  return typeof intent.block_count === 'number' && Number.isInteger(intent.block_count) && intent.block_count > 0
    ? Math.min(intent.block_count, 8)
    : null
}

async function loadTaskSubjectsForStudyBlocks(
  supabase: AuthenticatedRequest['supabase'],
  userId: string,
  limit: number,
): Promise<string[]> {
  try {
    const { data, error } = await supabase
      .from('tasks')
      .select('title, due_at, status')
      .eq('user_id', userId)
      .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
      .order('due_at', { ascending: true })
      .limit(30)

    if (error) return []
    return subjectsFromTasks((data ?? []) as StudyTaskForSubjects[], limit, new Date())
  } catch {
    return []
  }
}

async function applyTaskSubjectsToStudyBlocksIntent(
  parsed: unknown,
  supabase: AuthenticatedRequest['supabase'],
  userId: string,
): Promise<unknown> {
  if (!isStudyBlocksAction(parsed) || !studyBlocksNeedTaskSubjects(parsed)) return parsed

  const subjectLimit = getStudyBlocksSubjectLimit(parsed)
  if (!subjectLimit) return parsed

  const taskSubjects = await loadTaskSubjectsForStudyBlocks(supabase, userId, subjectLimit)
  if (taskSubjects.length === 0) return parsed

  return {
    ...parsed,
    subjects: taskSubjects,
  }
}

// AST-031: requests that carry `conversation_id` get their history from the
// server and their turn saved; everything else passes through unchanged.
export async function POST(req: Request) {
  const viaApiKey = req.headers.get('authorization')?.startsWith('Bearer sc-') === true
  return runAsAgent(viaApiKey ? 'public_api_agent' : 'ask_scholarcal', () => withServerConversation(req, handleSchedulePost))
}

async function handleSchedulePost(req: Request) {
  let hold: CreditHold | null = null
  let scheduleMessage = ''
  try {
    const rawBody = await req.text()
    if (new TextEncoder().encode(rawBody).byteLength > MAX_SCHEDULE_BODY_BYTES) {
      return NextResponse.json({ error: 'Request body is too large', code: 'SCHEDULE_REQUEST_TOO_LARGE' }, { status: 413 })
    }
    let decodedBody: unknown
    try {
      decodedBody = JSON.parse(rawBody || '{}')
    } catch {
      return NextResponse.json({
        error: 'The scheduling request could not be read. Please refresh the page and try again.',
        code: 'SCHEDULE_REQUEST_INVALID',
      }, { status: 400 })
    }
    const incomingMessage = typeof decodedBody === 'object' && decodedBody !== null
      ? (decodedBody as { message?: unknown }).message : undefined
    if (typeof incomingMessage === 'string' && incomingMessage.length > MAX_ASSISTANT_MESSAGE_CHARS) {
      return NextResponse.json({
        error: 'This message is too long to read in full. Please upload the document or split it into smaller sections. Nothing has been scheduled.',
        code: 'ASSISTANT_MESSAGE_TOO_LONG',
      }, { status: 413 })
    }
    const parsedBody = scheduleRequestSchema.safeParse(normalizeScheduleRequestBody(decodedBody))
    if (!parsedBody.success) {
      const decodedMessage = typeof decodedBody === 'object' && decodedBody !== null && typeof (decodedBody as { message?: unknown }).message === 'string'
        ? (decodedBody as { message: string }).message
        : ''
      if (needsTimeClarification(decodedMessage) || looksLikeMultiItemSchedulingRequest(decodedMessage)) {
        return NextResponse.json(clarificationPayload({ message: decodedMessage, missing: ['time'] }))
      }
      // A readable message with an otherwise-broken payload is recoverable:
      // answer in-conversation instead of surfacing a raw 400 error bubble.
      if (decodedMessage.trim().length > 0) {
        return NextResponse.json({
          stage: 'clarification',
          assistant_message: 'I had trouble reading that request. Could you rephrase it in one sentence, including what to schedule and when?',
        })
      }
      return NextResponse.json({
        error: 'The scheduling request could not be read. Please refresh the page and try again.',
        code: 'SCHEDULE_REQUEST_INVALID',
        details: parsedBody.error.flatten(),
      }, { status: 400 })
    }
    const body = parsedBody.data
    const message: string = body.message
    scheduleMessage = message
    const history: HistoryMessage[] = body.history
    // AST-017: a short answer to the assistant's question ("8:30 PM") is read
    // together with the request it answers.
    const modelMessage = withOpenRequestContext(
      buildAttachmentAwareModelMessage(message, body.attachment_context),
      message,
      body.history,
    )
    // Jarvis mode later prepends turns from earlier sessions to `history`. Only
    // this conversation's own turns can hold times the owner stated for the
    // request being scheduled (PLN-013), so keep an untouched copy for that.
    const conversationHistory: HistoryMessage[] = [...history]
    const sessionId = body.session_id ?? ''
    const resolvedSessionId = sessionId || 'legacy'
    const jarvisMode = body.jarvis_mode

    const auth = await authenticateRequest(req, { apiKeyScope: 'agent:write' })
    if (!auth) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied
    const sandbox = req.headers.get('x-simulation-calendar')
    if (sandbox && (sandbox !== process.env.ASSISTANT_SIMULATION_CALENDAR || !UUID_PATTERN.test(sandbox)
      || auth.authMode !== 'api_key' || !sessionId || history.length || jarvisMode)) {
      return NextResponse.json({}, { status: 403 })
    }

    // SRCH-013: "search the web for how to link Canvas" goes to the web, not the built-in Canvas steps.
    const explicitWebQuery = searchTriggerPolicy.explicitWebLookupQuery(message)
    if (isCanvasHelpRequest(message) && !explicitWebQuery) {
      const answer = await answerCanvasHelp(supabase, user.id, message)
      return NextResponse.json({ stage: 'answer', assistant_message: answer })
    }

    // Questions about a workflow conflict must be answered from the durable
    // workflow, not from the model's bounded chat context. Otherwise the model
    // sees no calendar rows and can incorrectly claim there is no conflict even
    // while the immediately preceding workflow is paused on one.
    if (looksLikeWorkflowConflictQuestion(message)) {
      const { data: workflow } = await (supabase as any)
        .from('workflows')
        .select('id,status')
        .eq('user_id', user.id)
        .eq('status', 'awaiting_conflict_resolution')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (workflow) {
        const { data: steps } = await (supabase as any)
          .from('workflow_steps')
          .select('*')
          .eq('workflow_id', workflow.id)
          .order('step_order', { ascending: true })
        const workflowSteps = steps ?? []
        const awaitingStep = workflowSteps.find((step: { status?: string }) => (
          step.status === 'awaiting_conflict_resolution'
        )) ?? null

        return NextResponse.json({
          stage: 'workflow',
          assistant_message: describePausedWorkflow(workflowSteps, awaitingStep),
          workflow_id: workflow.id,
          status: workflow.status,
          steps: workflowSteps,
          awaiting_step: awaitingStep,
        })
      }
    }

    // AST-020: the scheduling model decides whether the owner approved an
    // overlap in this conversation (its `override_conflicts` reply field); the
    // server only checks the quoted words are the owner's. Set after the model
    // replies; null whenever no model reply carried an approval.
    let approvedOverrideReason: string | null = null
    const previousAssistantTurn = lastAssistantTurn(conversationHistory)

    // A completed command has already paid for model work and produced its
    // durable result. Replay it before reading settings, reserving quota,
    // loading retrieval context, or invoking the model. The operation comes
    // from the command row because intent extraction has not run yet.
    if (body.command_id) {
      const completedCommand = await findAnyCompletedEventCommand(supabase, {
        idempotencyKey: body.command_id,
      })
      if (completedCommand) {
        return NextResponse.json({
          stage: 'confirmed',
          idempotent: true,
          operation: completedCommand.operation,
          eventId: completedCommand.eventId,
          receipt: completedCommand.receipt,
          assistant_message: completedCommand.status === 'partially_synced'
            ? 'That ScholarCal calendar change was already completed, but connected-calendar sync remains incomplete. No duplicate event was created.'
            : 'That scheduling command was already completed. No duplicate event was created.',
        })
      }
    }

    // Resolve "today" in the user's timezone so relative dates ("tomorrow") are correct.
    // Priority: 1) user_settings DB row, 2) client-sent timezone (fast-path for new sessions
    // before ClientLayout has synced the browser TZ to the DB), 3) UTC as a neutral fallback.
    // 'America/New_York' was the old fallback — wrong for every non-ET user on first session.
    let userTimezone = body.client_timezone && isValidIANA(body.client_timezone)
      ? body.client_timezone
      : 'UTC'
    // Where the assistant is allowed to place things: buffer, working hours,
    // daily cap. Resolved once and reused by the free-window search and the
    // system prompt so they cannot disagree.
    let scheduleOverClashes = false
    let schedulingPreferences = DEFAULT_SCHEDULING_PREFERENCES
    try {
      let { data: settings, error: settingsError } = await (supabase as any)
        .from('user_settings')
        .select('timezone, buffer_minutes, day_start_hour, day_end_hour, max_daily_scheduled_hours, schedule_over_clashes')
        .eq('user_id', user.id)
        .single()
      // Retain timezone and working hours on a server awaiting the additive migration.
      if (settingsError?.code === '42703') {
        const legacy = await (supabase as any).from('user_settings')
          .select('timezone, buffer_minutes, day_start_hour, day_end_hour, max_daily_scheduled_hours')
          .eq('user_id', user.id).single()
        settings = legacy.data
      }
      scheduleOverClashes = settings?.schedule_over_clashes === true
      if (settings?.timezone) userTimezone = settings.timezone

      // An explicit "15 min buffer between meetings" rule outranks the slider.
      const { data: bufferRules } = await (supabase as any)
        .from('user_rules')
        .select('parsed_condition')
        .eq('user_id', user.id)
        .eq('enabled', true)

      schedulingPreferences = resolveSchedulingPreferences(
        settings,
        bufferMinutesFromRules(bufferRules),
      )
    } catch { /* fall back to client-sent or UTC, and default preferences */ }

    const requestNow = new Date()
    const today = requestNow.toLocaleDateString('en-CA', { timeZone: userTimezone }) // YYYY-MM-DD
    const eventCreationPolicy = new AssistantEventCreationPolicy(requestNow, userTimezone)
    let accessibleSharedCalendars: AccessibleSharedCalendar[] = []
    try {
      accessibleSharedCalendars = await listAccessibleSharedCalendars(supabase, user.id)
    } catch (error) {
      console.warn('[schedule.sharedCalendars]', {
        category: 'context_unavailable',
        error: error instanceof Error ? error.message : String(error),
      })
    }
    // Answering a question the assistant just asked is a destination signal in
    // its own right. Without this a bare "friends" carries no calendar cue,
    // falls through to Personal, and the write silently lands on the wrong
    // calendar while the assistant reports success.
    let assistantCalendarResolution: AssistantCalendarResolution =
      new AssistantCalendarConversationPolicy().resolve(message, accessibleSharedCalendars, history)
    if (sandbox) {
      const target = await resolveWritableCalendarDestination(supabase, user.id, sandbox)
      if (!target.ok || target.destination.sharedCalendarId !== sandbox) return NextResponse.json({}, { status: 403 })
      assistantCalendarResolution = { kind: 'shared', destination: target.destination }
    }
    let assistantFreeWindows: ReturnType<typeof findFreeWindows> = []
    let assistantFreeTime: FreeTimeSection[] = []
    let urgentTaskTitles: string[] = []
    const fallbackStudyBlocksIntent = inferStudyBlocksIntentFromMessage(message)
    const deterministicStudyBlocksIntent = resolveStudyBlocksIntentFromClarification(message, history)
    const deterministicMultiEventWorkflow = inferMultiEventWorkflowFromMessage(message, today, userTimezone)
    const activeClarificationContract = sandbox ? null : await getLatestPendingClarificationContract(supabase, user.id, resolvedSessionId).catch(() => null)
    const contractResolvedStudyBlocksIntent = activeClarificationContract?.contract_type === 'study_blocks_duration'
      ? resolveStudyBlocksIntentFromContract(message, activeClarificationContract.payload as any)
      : null
    const contractResolvedBookingIntent = activeClarificationContract
      && ['booking_duration', 'booking_contact', 'booking_preferred_window'].includes(activeClarificationContract.contract_type)
      ? resolveBookingIntentFromContract(
        message,
        activeClarificationContract.contract_type,
        activeClarificationContract.payload as Record<string, unknown>,
        today,
      )
      : null

    // Answering yes to an off-platform proposal prepares a draft for Send.
    if (activeClarificationContract?.contract_type === 'confirm_negotiation_email') {
      const decision = resolveYesNo(message)
      const pendingEmail = activeClarificationContract.payload as {
        targetEmail?: string
        subject?: string
        body?: string
        freeSlotCount?: number
      }

      if (decision === 'yes' && pendingEmail.targetEmail && pendingEmail.subject && pendingEmail.body) {
        const { held } = await new NegotiationEngine(supabase).sendNegotiationProposalEmail(user.id, {
          targetEmail: pendingEmail.targetEmail,
          subject: pendingEmail.subject,
          body: pendingEmail.body,
          freeSlotCount: pendingEmail.freeSlotCount ?? 0,
        })
        await resolveClarificationContract(supabase, activeClarificationContract.id, { sent: false, held: held === true }).catch(() => {})
        return NextResponse.json({
          stage: held ? 'negotiation_fallback' : 'clarification',
          assistant_message: held
            ? `The email to ${pendingEmail.targetEmail} is waiting for the account owner to press Send in ScholarCal.`
            : `${pendingEmail.targetEmail} is not on the platform yet, and no connected Google/Microsoft account was available to email them. Connect one in Settings → Integrations, then try again.`,
          fallbackEmail: pendingEmail.targetEmail,
        })
      }

      if (decision === 'no') {
        await resolveClarificationContract(supabase, activeClarificationContract.id, { sent: false, declined: true }).catch(() => {})
        return NextResponse.json({
          stage: 'clarification',
          assistant_message: "Okay, I won't send that email.",
        })
      }
      // Ambiguous reply — leave the contract pending (it expires on its own
      // via BOOKING_CLARIFICATION_TTL_MS) and fall through to normal handling.
    }

    // Fetch active user rules to inject into system prompt
    let userRules: string[] = []
    try {
      const { data: rules } = await supabase
        .from('user_rules')
        .select('rule_text')
        .eq('user_id', user.id)
        .eq('enabled', true)
        .limit(MAX_USER_RULES)
      if (rules && rules.length > 0) {
        let remainingRuleChars = MAX_USER_RULES_TOTAL_CHARS
        userRules = rules.flatMap((r: { rule_text: string }) => {
          if (remainingRuleChars <= 0 || typeof r.rule_text !== 'string') return []
          const rule = r.rule_text.trim().slice(0, Math.min(MAX_USER_RULE_CHARS, remainingRuleChars))
          remainingRuleChars -= rule.length
          return rule ? [rule] : []
        })
      }
    } catch { /* ignore — rules are optional */ }

    // ── Jarvis mode: inject cross-session history for persistent memory ──────
    if (jarvisMode && history.length < 20) {
      try {
        const { data: priorMessages } = await supabase
          .from('assistant_messages')
          .select('role, content')
          .eq('user_id', user.id)
          .in('role', ['user', 'assistant'])
          .order('created_at', { ascending: false })
          .limit(20)

        if (priorMessages && priorMessages.length > 0) {
          let remainingHistoryChars = MAX_STORED_HISTORY_TOTAL_CHARS
          const priorHistory = priorMessages
            .flatMap((m: { role: string; content: string }) => {
              if (remainingHistoryChars <= 0 || typeof m.content !== 'string') return []
              if (m.role !== 'user' && m.role !== 'assistant') return []
              if (m.content.length > MAX_STORED_HISTORY_ITEM_CHARS || m.content.length > remainingHistoryChars) return []
              const content = m.content
              remainingHistoryChars -= content.length
              return content ? [{ role: m.role, content } satisfies HistoryMessage] : []
            })
            .reverse()
          // Deduplicate: remove any prior messages that are already in the current history
          const currentContentSet = new Set(history.map(h => h.content))
          const uniquePrior = priorHistory.filter(m => !currentContentSet.has(m.content))
          if (uniquePrior.length > 0) {
            history.unshift(...uniquePrior)
            // Keep total history manageable
            if (history.length > 24) {
              history.splice(0, history.length - 24)
            }
          }
        }
      } catch { /* non-blocking — continue without cross-session history */ }
    }

    // ── Unwrap envelope { assistant_message, intent } ─────────────────────────
    let timing: ReturnType<typeof readTiming>
    let assistantMessage = ''
    // What was searched, when, and whether it produced anything. Returned with
    // the reply so the client can persist it on the message's metadata — a
    // searched fact should be traceable after the fact, not just plausible.
    let webLookupAudit: { query: string; at: string; ok: boolean } | null = null
    // Study blocks intents (deterministic regex match) take priority over stale
    // booking contracts, because "later today" in a study blocks message can
    // accidentally resolve a booking_preferred_window contract.
    let parsed: unknown = deterministicMultiEventWorkflow
      ?? contractResolvedStudyBlocksIntent
      ?? deterministicStudyBlocksIntent
      ?? fallbackStudyBlocksIntent
      ?? contractResolvedBookingIntent
    if (!parsed) {
      if (!process.env.OPENAI_API_KEY) {
        const clientMessage = 'ScholarCal\'s AI scheduling connection is not configured. Please contact support; your calendar was not changed.'
        console.error('[schedule.llm]', {
          category: 'configuration_missing_api_key',
          model: DEFAULT_ASSISTANT_CHAT_MODEL,
        })
        return NextResponse.json({
          error: clientMessage,
          assistant_message: clientMessage,
          code: 'LLM_CONFIGURATION_ERROR',
          retryable: false,
        }, { status: 503 })
      }

      hold = await reserveCredits({
        userId: user.id, kind: 'ai_scheduling',
        key: 'schedule:' + (body.command_id ?? crypto.randomUUID()),
        agent: auth.authMode === 'api_key' ? { keyId: auth.keyId, write: true } : undefined,
      })
      const aiQuota = hold ? { allowed: true as const, reservationId: hold.id, idempotent: false } : await reserveWeeklyFeatureUsage(supabase, 'ai_scheduling', {
        // This route does not persist/cache the LLM response by request key, so
        // each real upstream attempt must own a fresh quota reservation. Never
        // let a caller reuse one reservation while repeating paid API calls.
        idempotencyKey: upstreamUsageAttemptKey('ai-scheduling-call'),
        metadata: { sessionId: resolvedSessionId, client: auth.authMode },
        ...(auth.authMode === 'api_key' ? { trustedUserId: user.id } : {}),
      })
      if (!aiQuota.allowed) {
        return NextResponse.json(weeklyUsageLimitPayload(aiQuota), { status: 429 })
      }
      if (aiQuota.idempotent) {
        // A fresh UUID should never resolve to another active attempt. If it
        // somehow does, do not make or refund an upstream call against a
        // reservation this request did not create.
        throw new Error('AI_USAGE_ATTEMPT_KEY_COLLISION')
      }
      const aiQuotaReservationId = aiQuota.reservationId!

      // ── RAG memory + study context + today's events injection ─────────
      let ragContext = formatAssistantCalendarContext(accessibleSharedCalendars)
      const unavailable = new Set<string>()
      const reportUnavailable = (source: string) => {
        unavailable.add(source)
        console.warn('[schedule.context] incomplete calendar read', { source })
      }
      const connectedEventReader = createConnectedReader(supabase, user.id, userTimezone, requestNow, reportUnavailable)
      try {
        // AST-010: only the owner's own events take up the owner's time. What
        // another member put on a shared calendar is not the owner's commitment.
        const ownBusy = new QueryBusySpanSource(() => scopeOwnerCommitmentRead(
          (supabase as any)
            .from('user_events')
            .select('start_time, end_time, all_day'),
          user.id,
        ))
        // AST-016: what is on the owner's connected Google or Outlook calendar
        // takes up their time too. Canvas items are due dates, not busy time.
        const connectedBusy = new OptionalBusySpanSource(
          new QueryBusySpanSource(() => (supabase as any)
            .from('external_events')
            .select('start_time, end_time, all_day')
            .eq('user_id', user.id)
            .eq('is_stale', false)
            .or(ACTIVE_EVENT_FILTER)
            .in('provider', ['google', 'microsoft'])),
          (error) => console.warn('[schedule.availability]', {
            category: 'connected_calendar_busy_time_unavailable',
            error: error instanceof Error ? error.message : String(error),
          }),
        )
        const liveBusy: Array<{ start_time: string; end_time: string; all_day?: boolean | null }> = []
        if (!hasExplicitClockTime(message) && looksLikeTaskBatchForAutoPlacement(message)) {
          const availabilityEnd = new Date(Date.now() + 8 * 86_400_000)
          const liveAvailability = await checkLiveAvailability(supabase, user.id, {
            start: new Date(),
            end: availabilityEnd,
          })
          if (liveAvailability.verified) {
            liveBusy.push(...liveAvailability.conflicts.map((conflict) => ({
              start_time: conflict.start,
              end_time: conflict.end,
              all_day: false,
            })))
          } else {
            console.warn('[schedule.availability]', {
              category: 'connected_calendar_verification_failed_for_proposal',
              providers: liveAvailability.providers.map((provider) => ({
                provider: provider.provider,
                state: provider.state,
              })),
            })
          }
        }
        // Buffer-padded on purpose. The windows handed to the model are the
        // space it chooses from, so leaving the padding out here is what let
        // it answer "9-10 then 10-11" — adjacent times were legal options.
        // Removing them from the window set is more reliable than any
        // instruction telling the model not to pick them.
        // AST-015: the days nearest to now, plus every day or period the owner
        // named in this turn or the one before it, however far ahead.
        const previousOwnerTurn = [...conversationHistory].reverse().find((turn) => turn.role === 'user')?.content ?? ''
        assistantFreeTime = await new AssistantFreeTimeFinder(new CombinedBusySpanSource([
          ownBusy,
          new OptionalBusySpanSource({
            async busyBetween(startIso, endIso) {
              const span = { startIso, endIso }
              if (!outsideSync(span, requestNow)) return connectedBusy.busyBetween(startIso, endIso)
              const rows = await connectedEventReader.overlapping(span, Infinity)
              return rows.filter(row => row.source !== 'canvas')
            },
          }, () => reportUnavailable('connected')),
          { busyBetween: async () => liveBusy },
        ])).find({
          text: `${message}\n${previousOwnerTurn}`,
          now: requestNow,
          timezone: userTimezone,
          hours: resolveRequestedTimeFrame(timeFrameText(message, previousOwnerTurn))?.toHour === NIGHT.toHour
            ? { ...schedulingPreferences, dayStartHour: NIGHT.fromHour, dayEndHour: NIGHT.toHour }
            : searchHours(schedulingPreferences),
        })
        assistantFreeWindows = allFreeWindows(assistantFreeTime)
      } catch (error) {
        console.warn('[schedule.availability]', {
          category: 'free_window_context_unavailable',
          error: error instanceof Error ? error.message : String(error),
        })
      }
      try {
        // AST-005 / AST-013: the events nearest to now, every event on a day the
        // owner named, and events whose title matches their words. A short
        // follow-up ("and the day after?") keeps the days of the turn before it.
        const previousUserTurn = [...conversationHistory].reverse().find((turn) => turn.role === 'user')?.content ?? ''
        const ownEventReader = new SupabaseAssistantEventReader(() => scopeAssistantEventRead(
          (supabase as any)
            .from('user_events')
            .select('id, user_id, title, start_time, end_time, location, source, color, reminder_schedule, all_day, recurrence_rule, shared_calendar_id'),
          user.id,
          accessibleSharedCalendars,
        ))
        const relevantEventsQuery = createAssistantEventGatherer(new CombinedAssistantEventReader(
          ownEventReader,
          [connectedEventReader],
          () => reportUnavailable('connected'),
        )).gather({ text: `${message}\n${previousUserTurn}`, now: requestNow, timezone: userTimezone })
        const [memories, studyCoursesRes, studySessionsRes, relevantEvents, planningTasksRes] = await Promise.all([
          queryMemory(supabase, user.id, message, { topK: 5, categories: ['preference', 'schedule_habit', 'study_pattern'] }).catch(() => []),
          (supabase as any).from('study_courses').select('id, name, weight, color, archived').eq('user_id', user.id).eq('archived', false),
          (supabase as any).from('study_sessions').select('id, course_id, duration_minutes, notes, logged_at, source').eq('user_id', user.id).gte('logged_at', new Date(Date.now() - 30 * 86400000).toISOString()),
          relevantEventsQuery,
          (supabase as any).from('tasks')
            .select('id,title,due_at,priority,status,estimated_hours,source_type,source_ref')
            .eq('user_id', user.id)
            .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
            .lte('due_at', new Date(Date.now() + 8 * 86_400_000).toISOString())
            .order('due_at', { ascending: true })
            .limit(50),
        ])

        if (memories.length > 0) {
          ragContext += '\n\n━━━ USER CONTEXT (from memory) ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
          ragContext += memories.map(m => `• [${m.category}] ${m.content}`).join('\n')
          ragContext += '\nUse remembered time-of-day or duration preferences only to rank conflict-free windows; calendar availability and stated deadlines always take priority.\n'
        }

        const courses = (studyCoursesRes.data ?? []) as Course[]
        const sessions = (studySessionsRes.data ?? []) as Session[]
        if (courses.length > 0) {
          const report = computeWeightedReport(courses, sessions)
          ragContext += '\n\n━━━ STUDY TRACKER STATUS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
          ragContext += `Engagement: ${report.engagementLevel} (score ${report.totalWeightedScore.toFixed(1)})\n`
          ragContext += `Courses: ${report.courseStats.map(c => `${c.courseName} (${c.totalMinutes.toFixed(0)}min, avg ${c.averageMinutes.toFixed(0)}min)`).join(', ')}\n`
          if (report.engagementLevel === 'Low') {
            ragContext += 'Consider proactively suggesting study blocks for under-studied courses.\n'
          }
        }

        const planningTasks = (planningTasksRes.data ?? []) as DeadlineContextTask[]
        if (planningTasks.length > 0) {
          const localDate = (instant: string) => new Date(instant).toLocaleDateString('en-CA', { timeZone: userTimezone })
          // Peer-delegated task titles are fenced as data (AGT-015).
          const deadlineContext = buildTaskDeadlineContext(planningTasks, { today, localDate })
          urgentTaskTitles = deadlineContext.urgentTaskTitles
          ragContext += deadlineContext.context
        }

        // Listed by date so the model can tell which day an event is on, and so
        // follow-up enrichment can update the same id.
        const relevantEventsSection = formatAssistantEvents(relevantEvents, {
          timezone: userTimezone,
          sharedCalendarName: (id) => accessibleSharedCalendars.find((calendar) => calendar.id === id)?.name ?? null,
        })
        if (relevantEventsSection) ragContext = `${relevantEventsSection}\n\n${ragContext}`

        const freeTimeSection = formatFreeTime(assistantFreeTime)
        if (freeTimeSection) ragContext += `\n\n${freeTimeSection}`
      } catch { /* non-blocking — continue without optional memory/study context */ }

      if (unavailable.size) {
        ragContext = `Calendar coverage is partial (${[...unavailable].join(', ')} unavailable). Counts only include readable calendars. Disclose this and do not claim a slot is free.\n${ragContext}`
      }
      if (!ragContext.includes('YOUR FREE WINDOWS')) {
        const freeTimeSection = formatFreeTime(assistantFreeTime)
        if (freeTimeSection) ragContext += `\n\n${freeTimeSection}`
      }

      const mcpCatalog = await buildMcpToolCatalog(supabase, user.id).catch(() => [])
      // Static instructions first and the date/time and per-request context last,
      // so OpenAI's prompt cache can reuse the long common prefix (PERF-013).
      const health = await loadCalendarHealth(supabase, user.id).catch(() =>
        '\nCalendar sync health is unknown. Qualify claims about availability.\n')
      ragContext = health + ragContext
      const systemPrompt = buildScheduleSystemPrompt({
        today,
        localNow: eventCreationPolicy.localNow,
        userRules,
        timezone: userTimezone,
        preferences: schedulingPreferences,
        stableSuffix: formatMcpToolCatalog(mcpCatalog).slice(0, MAX_MCP_CATALOG_CHARS) + STATUS_INSTRUCTION
          + (body.attachment_context ? `\n\n${ATTACHMENT_REFERENCE_SYSTEM_GUARD}` : ''),
        dynamicSuffix: ragContext.slice(0, MAX_RAG_CONTEXT_CHARS),
      })
      const baseUrl = getOpenAIBaseUrl(systemPrompt, history, modelMessage)
      const nyquestHeaders = getNyquestSafetyHeaders(baseUrl)

      let aiRes: Response
      try {
        aiRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
            ...nyquestHeaders,
          },
          body: JSON.stringify({
            ...buildChatCompletionModelParams({
              model: DEFAULT_ASSISTANT_CHAT_MODEL,
              temperature: 0.1,
              reasoning_effort: 'low', // intent parsing + time resolution needs reliability over raw speed
              json: true,
            }),
            messages: [
              { role: 'system', content: systemPrompt },
              ...history,
              { role: 'user', content: modelMessage },
            ],
          }),
          signal: AbortSignal.timeout(75_000),
        })
      } catch (error) {
        if (!hold) await safelyRefundWeeklyFeatureUsage(user.id, aiQuotaReservationId, 'ai_scheduling_upstream_failed')
        const timedOut = error instanceof Error
          && (error.name === 'TimeoutError' || error.name === 'AbortError')
        const clientMessage = timedOut
          ? 'AI scheduling took too long. Please try again; your calendar was not changed.'
          : 'AI scheduling is temporarily unavailable. Please try again in a moment; your calendar was not changed.'
        console.warn('[schedule.llm]', {
          category: timedOut ? 'upstream_timeout' : 'upstream_transport_failed',
          model: DEFAULT_ASSISTANT_CHAT_MODEL,
        })
        return NextResponse.json({
          error: clientMessage,
          assistant_message: clientMessage,
          code: timedOut ? 'LLM_UPSTREAM_TIMEOUT' : 'LLM_UPSTREAM_UNAVAILABLE',
          retryable: true,
        }, { status: timedOut ? 504 : 502 })
      }

      if (!aiRes.ok) {
        if (!hold) await safelyRefundWeeklyFeatureUsage(user.id, aiQuotaReservationId, 'ai_scheduling_upstream_rejected')
        const diagnostic = await readOpenAIErrorDiagnostic(aiRes)
        console.warn('[schedule.llm]', {
          category: 'upstream_rejected',
          upstreamStatus: aiRes.status,
          model: DEFAULT_ASSISTANT_CHAT_MODEL,
          requestId: diagnostic.requestId,
          upstreamType: diagnostic.type,
          upstreamCode: diagnostic.code,
          upstreamParam: diagnostic.param,
        })
        const quotaConfigurationFailure = aiRes.status === 429
          && (diagnostic.code === 'insufficient_quota'
            || diagnostic.code === 'billing_hard_limit_reached')
        const retryable = !quotaConfigurationFailure && (aiRes.status === 408
          || aiRes.status === 409
          || aiRes.status === 429
          || aiRes.status >= 500)
        let clientMessage = 'ScholarCal\'s AI scheduling connection needs attention. Please contact support; your calendar was not changed.'
        if (retryable) {
          clientMessage = 'The AI scheduling service is temporarily busy. Please try again in a moment; your calendar was not changed.'
        } else if (quotaConfigurationFailure) {
          clientMessage = 'ScholarCal\'s AI service has no available usage quota. Please contact support; your calendar was not changed.'
        } else if (aiRes.status === 404) {
          clientMessage = 'ScholarCal\'s configured AI model is unavailable. Please contact support; your calendar was not changed.'
        }
        return NextResponse.json({
          error: clientMessage,
          assistant_message: clientMessage,
          code: retryable ? 'LLM_UPSTREAM_UNAVAILABLE' : 'LLM_CONFIGURATION_ERROR',
          retryable,
          // Correlates a "contact support" report with the upstream_rejected log line.
          ...(diagnostic.requestId ? { request_id: diagnostic.requestId } : {}),
        }, { status: retryable ? 503 : 502 })
      }

      const ai = await aiRes.json()
      const content = ai?.choices?.[0]?.message?.content ?? ''

      console.info('[schedule.llm]', {
        category: 'upstream_response',
        upstreamStatus: aiRes.status,
        contentLength: typeof content === 'string' ? content.length : 0,
      })

      if (!content) {
        console.error('[schedule.llm]', {
          category: 'empty_response',
          upstreamStatus: aiRes.status,
          contentLength: 0,
        })
        return NextResponse.json({
          stage: 'clarification',
          assistant_message: 'The AI assistant returned an empty response. Please try again.',
        })
      }

      // CRD-001 shadow meter: what this completed request would cost in
      // credits, with the model's token usage. Never blocks; runs after the response.
      if (hold) await hold.settle(usageFromChatCompletion(ai, DEFAULT_ASSISTANT_CHAT_MODEL))
      else meterAiScheduling({
        userId: user.id,
        authMode: auth.authMode,
        reservationId: aiQuotaReservationId,
        surface: 'assistant_schedule',
        completion: ai,
        model: DEFAULT_ASSISTANT_CHAT_MODEL,
      })

      const reply = readModelReply(content)
      const status = await statusResponse(supabase, user.id, reply.negotiationStatus)
      if (status) return NextResponse.json(status)
      timing = readTiming(reply.timing)
      // AST-020: honoured only when the quoted words are the owner's own,
      // from this request. A refused claim is logged by category only.
      approvedOverrideReason = acceptModelConflictOverride(reply.conflictOverride ?? null, message, conversationHistory)
      if (reply.conflictOverride && !approvedOverrideReason) {
        console.warn('[schedule.llm]', { category: 'conflict_override_refused' })
      }
      if (reply.intent !== null) {
        assistantMessage = stripUiMechanicLeakage(reply.assistantMessage)
        parsed = reply.intent
      } else if (fallbackStudyBlocksIntent) {
        parsed = fallbackStudyBlocksIntent
      } else if (explicitWebQuery) {
        // SRCH-013: the owner asked for the web; a prose reply from memory is not an answer.
        parsed = { action: 'web_lookup', query: explicitWebQuery }
      } else {
        // LLM returned plain text (or unparseable JSON) — treat as clarification
        console.warn('[schedule.llm]', {
          category: 'plain_text_clarification',
          contentLength: content.length,
        })
        const deterministicBatch = !hasExplicitClockTime(message)
          ? deterministicTaskBatch(message, assistantFreeWindows, userTimezone)
          : null
        // AST-012: a cut-off reply lost the structured times behind any clock time
        // it names, so those times cannot be checked against the owner's calendar.
        // Its words are then not shown; open times are found again from free windows.
        // A time the owner said themselves is not an offer; repeating it is fine.
        const ownerClockMinutes = statedClockTimes(message).map((clock) => clock.minutes)
        const uncheckedTimeOffer = reply.repairs.includes('dropped_truncated_intent')
          && statedClockTimes(reply.assistantMessage).some((clock) => !ownerClockMinutes.includes(clock.minutes))
        // Only prose the normalizer vouches for: a raw or truncated JSON payload never reaches the chat.
        const prose = uncheckedTimeOffer ? '' : stripUiMechanicLeakage(reply.assistantMessage)
        if (deterministicBatch) {
          parsed = deterministicBatch
        } else if (needsTimeClarification(message) || uncheckedTimeOffer) {
          return NextResponse.json(clarificationPayload({
            message, history, modelMessage: prose, missing: ['time'], windows: assistantFreeWindows, timezone: userTimezone,
          }))
        } else {
          return NextResponse.json(clarificationPayload({
            message, history, modelMessage: prose, missing: [], windows: assistantFreeWindows, timezone: userTimezone,
          }))
        }
      }

      // ── Web lookup: the model asked to open a link or search for something
      // it doesn't already know (e.g. a pasted schedule PDF, a train time).
      // Fetch it once, then re-run the same prompt with the result attached
      // so the model can produce a real, actionable intent.
      if (searchTriggerPolicy.requiresLookupForScheduling(message)
        && !webLookupIntentSchema.safeParse(parsed).success) {
        parsed = { action: 'web_lookup', query: `Find the current official date, time, and venue for this event: ${message}` }
      }
      // SRCH-013: "search the web for…" / "browse…" is a request to go online,
      // not a hint the model may ignore by answering from memory.
      if (explicitWebQuery && !webLookupIntentSchema.safeParse(parsed).success) {
        parsed = { action: 'web_lookup', query: explicitWebQuery }
      }
      // A bare follow-up question about the same timetable/schedule fact
      // ("is there an earlier one?") must force a real lookup too — the model
      // answering "answer" here instead of "web_lookup" is exactly how a
      // guessed departure time gets narrated as fact.
      const factQuestionContext = history.slice(-4).map((turn) => turn.content).join(' ')
      // Also when the model did choose web_lookup: its query for a bare
      // follow-up carries no route, date or operator, so the context is added.
      const modelLookup = webLookupIntentSchema.safeParse(parsed)
      const factLookupQuery = searchTriggerPolicy.factLookupQueryFor(
        message,
        factQuestionContext,
        modelLookup.success ? modelLookup.data.query : null,
      )
      if (factLookupQuery) {
        parsed = { action: 'web_lookup', query: factLookupQuery }
      }
      const maybeWebLookup = webLookupIntentSchema.safeParse(parsed)
      if (maybeWebLookup.success && searchTriggerPolicy.permitsLookup(message)) {
        webLookupAudit = { query: maybeWebLookup.data.query, at: new Date().toISOString(), ok: false }
        const enrichment = await performWebLookupEnrichment({
          query: maybeWebLookup.data.query,
          systemPrompt,
          history,
          message: modelMessage,
          baseUrl,
          nyquestHeaders,
          allowAnswer: searchTriggerPolicy.permitsAnswer(message),
        })
        assistantMessage = stripUiMechanicLeakage(enrichment.assistantMessage)
        parsed = enrichment.parsed
        webLookupAudit.ok = parsed !== null
      } else if (maybeWebLookup.success) {
        // The policy vetoed the search: this turn is a plain scheduling
        // instruction with nothing external in it, so a lookup would spend a
        // paid call to learn nothing the user could not just tell us. Ask them
        // instead of guessing — and replace the model's message, which at this
        // point says something about searching that is no longer happening.
        parsed = null
        assistantMessage = 'I want to get that right rather than guess. What are the details — date, time, and anything else I should put on it?'
      }
    }

    // ── Post-LLM memory extraction (best-effort, non-blocking) ──────────────
    if (!sandbox) void (async () => {
      try {
        const allMessages = [...history, { role: 'user', content: message }]
        const insights = extractMemorableInsights(allMessages)
        for (const insight of insights.slice(0, 3)) {
          await storeMemory(supabase, user.id, insight.content, insight.category, {}, 'assistant')
        }
      } catch { /* non-blocking */ }
    })()

    // Completing a partial event can replace a whole list of preferred events.
    const oversizedProposal = oversizedProposalResponse(parsed)
    if (oversizedProposal) return oversizedProposal

    parsed = await applyTaskSubjectsToStudyBlocksIntent(parsed, supabase, user.id)
    parsed = applyExplicitProviderTargetOverride(parsed, message)
    parsed = eventCreationPolicy.complete(parsed, message, history)

    // A crowded loose plan can arrive as a clarification. Only promote
    // validated event candidates to a reviewable proposal, never tool actions.
    if (timing?.kind === 'loose') {
      const crowded = z.object({
        action: z.literal('ask_clarification'),
        preferred_events: z.array(z.object({
          title: z.string().trim().min(1), date: z.string().date(),
          start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          flexible: z.boolean(),
        }).refine(item => item.start_time < item.end_time)).min(2).max(MAX_EVENTS_PER_REQUEST),
      }).safeParse(parsed)
      if (crowded.success) parsed = { action: 'workflow', steps: crowded.data.preferred_events.map(params => ({ action: 'create_event', params })) }
    }
    const preliminaryAction = (parsed as { action?: unknown } | null)?.action
    if (!needsTiming(preliminaryAction)) timing = undefined
    if (timing?.day_part === 'night' && preliminaryAction === 'ask_clarification') {
      return NextResponse.json({ stage: 'clarification', assistant_message: 'What time at night works for you?', time_options: [] })
    }
    if (preliminaryAction !== 'negotiate_meeting' && (timing?.kind === 'missing' || (timing?.kind === 'loose' && preliminaryAction === 'ask_clarification'))) {
      const { option, ranked, title } = suggestedTime(parsed, assistantFreeWindows, requestNow, userTimezone, schedulingPreferences, timing.duration_minutes)
      if (timing.kind === 'missing') {
        return NextResponse.json({
          stage: 'clarification',
          assistant_message: option ? `What time works for you? I suggest ${option.label}.` : 'What day and time work for you?',
          time_options: option ? [option] : [],
        })
      }
      if (ranked && title) {
        const local = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: userTimezone, hour: '2-digit', minute: '2-digit' })
        const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: userTimezone })
        parsed = { action: 'workflow', steps: [{ action: 'create_event', params: {
          title, date: day(ranked.start), end_date: day(ranked.end), start_time: local(ranked.start), end_time: local(ranked.end),
        } }] }
      }
    }
    if (!timing && !hasExplicitClockTime(message)
      && (preliminaryAction === 'ask_clarification'
        || (preliminaryAction === 'create' && looksLikeTaskBatchForAutoPlacement(message)))) {
      parsed = deterministicTaskBatch(message, assistantFreeWindows, userTimezone, urgentTaskTitles) ?? parsed
    }

    // Check the final plan too, before either workflow schema can reject it.
    const oversizedPlan = oversizedProposalResponse(parsed)
    if (oversizedPlan) return oversizedPlan

    const question = pastQuestion(parsed, userTimezone, requestNow)
    const lastTurn = conversationHistory.at(-1)
    if (question && !(timing?.kind === 'past' && timing.confirmation === message.trim()
      && lastTurn?.role === 'assistant' && lastTurn.content === question)) {
      return NextResponse.json({ stage: 'clarification', code: 'PAST_TIME_CONFIRMATION', assistant_message: question })
    }
    // Keep explicit single events on the command-idempotent direct path.
    if (!sandbox && (parsed as { action?: string })?.action === 'create'
      && timing?.kind === 'loose') {
      const event = (parsed as { event?: Record<string, unknown> }).event
      if (event && !event.meeting_link) parsed = { action: 'workflow', steps: [{ action: 'create_event', params: event }] }
    }
    if (sandbox && (parsed as { action?: string })?.action !== 'ask_clarification') {
      const plan = workflowIntentSchema.safeParse(parsed)
      const steps = plan.success ? plan.data.steps : preliminaryAction === 'create'
        ? [{ action: 'create_event', params: (parsed as { event: Record<string, unknown> }).event }]
        : []
      if (!steps.length || steps.some(step => step.action !== 'create_event' || !step.params)) {
        return NextResponse.json({ code: 'SIMULATION_ACTION' }, { status: 422 })
      }
      parsed = { action: 'workflow', steps: steps.map(({ params }) => ({
        action: 'create_event',
        params: {
          title: params.title, date: params.date, start_time: params.start_time, end_time: params.end_time,
          flexible: params.flexible === false ? false : undefined, end_date: params.end_date, all_day: params.all_day, recurrence_rule: params.recurrence_rule,
          description: 'simulation:' + sessionId, reminder_mode: 'none',
        },
      })) }
    }

    // ── AST-020: the owner approved the clash the assistant just named ──────
    // Confirm the batch they were shown (same items and times), with the
    // override recorded, instead of re-planning and refusing on the same clash.
    if (approvedOverrideReason && previousAssistantTurn && isConflictProposalTurn(previousAssistantTurn)) {
      const pendingProposal = await findPendingConflictProposal(supabase, user.id, previousAssistantTurn)
      if (pendingProposal) {
        const { workflowId } = pendingProposal
        // Already confirmed (a tap on the card, or this same reply retried):
        // never plan or write the same items twice.
        const alreadyConfirmed = (status: string, steps: unknown[]) => NextResponse.json({
          stage: 'workflow',
          assistant_message: status === 'completed'
            ? 'That schedule was already added.'
            : 'That schedule is already being added.',
          workflow_id: workflowId,
          status,
          steps,
          awaiting_step: null,
          idempotent: true,
        })
        if (pendingProposal.status !== 'planning') {
          return alreadyConfirmed(pendingProposal.status, pendingProposal.steps)
        }
        const approvedSteps = await approveBatchConflictOverride(
          supabase, workflowId, pendingProposal.steps, 'model', [], new Date(), approvedOverrideReason,
        )
        const started = await startPlannedBatch(supabase, user.id, workflowId)
        if (!started) return alreadyConfirmed('running', approvedSteps)
        const runsInline = approvedSteps.every((step) => [
          'check_availability',
          'resolve_contact',
          'create_event',
          'add_conferencing',
        ].includes(step.action))
        if (runsInline) {
          const result = await runWorkflow(supabase, user.id, workflowId)
          return NextResponse.json({
            stage: 'workflow',
            // Success text comes from the verified run, never the model.
            assistant_message: result.status === 'completed'
              ? completedWorkflowMessage(result.steps, message)
              : describePausedWorkflow(result.steps, result.awaitingStep),
            workflow_id: workflowId,
            status: result.status,
            steps: result.steps,
            awaiting_step: result.awaitingStep,
            conflict_override: 'model',
            undo: result.status === 'completed' ? {
              available: true,
              expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            } : { available: false },
          })
        }
        await enqueueWorkflowDispatch(supabase, {
          workflowId,
          userId: user.id,
          action: 'run',
          payload: { source: 'assistant_conflict_override' },
        })
        await triggerWorkflowProcessor(req)
        return NextResponse.json({
          stage: 'workflow',
          assistant_message: 'Adding it as shown, overlaps included.',
          workflow_id: workflowId,
          status: 'running',
          steps: approvedSteps,
          awaiting_step: null,
          conflict_override: 'model',
        })
      }
    }

    // ── Answer — the user asked a question, not for a calendar change ────────
    // Terminal and non-mutating, so it needs no confirmation gate: accepting it
    // changes nothing the user owns. Placed before every write branch below so
    // an answer can never fall through into one.
    const maybeAnswer = answerIntentSchema.safeParse(parsed)
    if (maybeAnswer.success) {
      const answer = maybeAnswer.data
      // The model's own prose is preferred (it addresses the user's phrasing),
      // but the sources are attached either way — the composer, not the model,
      // is what guarantees the citation survives to the screen.
      const prose = safeUncommittedMessage(assistantMessage, answer.text) || answer.text
      return NextResponse.json({
        stage: 'answer',
        assistant_message: answerComposer.render({ text: prose, sources: answer.sources }),
        sources: answer.sources,
        ...(webLookupAudit ? { web_lookup: webLookupAudit } : {}),
      })
    }

    // ── Greet / smalltalk — no backend action ────────────────────────────────
    const topAction = (parsed as { action?: string })?.action
    if (topAction === 'greet') {
      return NextResponse.json({
        stage: 'clarification',
        assistant_message: safeUncommittedMessage(assistantMessage, 'Hey! What are we planning?'),
      })
    }

    // ── Workflow branch — multi-step agentic execution ───────────────────────
    const maybeWorkflow = workflowIntentSchema.safeParse(parsed)
    if (maybeWorkflow.success) {
      const requestedCreateSteps = maybeWorkflow.data.steps.filter((step) => step.action === 'create_event').length

      if (requestedCreateSteps > 0 && assistantCalendarResolution.kind === 'clarification') {
        return NextResponse.json({
          stage: 'clarification',
          code: assistantCalendarResolution.code,
          assistant_message: assistantCalendarResolution.message,
        })
      }

      const sharedCalendarId = assistantCalendarResolution.kind === 'shared'
        ? assistantCalendarResolution.destination.sharedCalendarId
        : null
      if (sharedCalendarId && maybeWorkflow.data.steps.some((step) => step.action === 'add_conferencing')) {
        return NextResponse.json({
          stage: 'clarification',
          code: 'SHARED_CALENDAR_CONFERENCING_UNSUPPORTED',
          assistant_message: 'Shared ScholarCal events cannot create a Google Meet or Teams replica. Use Personal for conferencing, or ask me to create the shared event without a video link.',
        }, { status: 409 })
      }

      const stepsWithTimezone = maybeWorkflow.data.steps.map(step => {
        // Only the server records an owner's conflict override (AST-020).
        const params = stripServerOnlyStepParams(step.params)
        if (step.action === 'create_event') {
          delete params.force
          delete params.override_start_iso
          delete params.override_end_iso
        }
        if (step.action === 'create_event' || step.action === 'check_availability') {
          return {
            ...step,
            params: {
              ...params,
              timezone: userTimezone,
              ...(step.action === 'create_event' ? { shared_calendar_id: sharedCalendarId } : {}),
            }
          }
        }
        return { ...step, params }
      })
      // AST-020: when the model reported (and the server verified) that the
      // owner approved overlaps in this request, every create step carries the
      // approval up front: `force` plus who approved it, the owner's quoted
      // words, and what it overlaps. `proposal-<index>` matches the ids the
      // preview check uses.
      const withOwnerOverride = (conflicts: ReadonlyArray<Record<string, unknown>>) => (
        scheduleOverClashes || approvedOverrideReason
          ? stepsWithTimezone.map((step, index) => step.action === 'create_event'
            ? {
              ...step,
              params: withConflictOverride(
                step.params,
                buildConflictOverrideRecord(scheduleOverClashes ? 'setting' : 'model', conflictsForStep(conflicts, `proposal-${index}`), new Date(), approvedOverrideReason ?? undefined),
              ),
            }
            : step)
          : stepsWithTimezone
      )

      const defer = timing?.kind === 'loose' || shouldDeferForBatchConfirmation(message, stepsWithTimezone, conversationHistory)
      if (defer || (requestedCreateSteps > 0 && (sharedCalendarId || !scheduleOverClashes))) {
        const proposedCreateSteps = stepsWithTimezone.filter((step) => step.action === 'create_event')
        const proposalIsConcrete = proposedCreateSteps.every((step) => (
          typeof step.params.title === 'string'
          && typeof step.params.date === 'string'
          && (step.params.all_day === true || (
            typeof step.params.start_time === 'string'
            && typeof step.params.end_time === 'string'
          ))
        ))

        // The confirmation re-runs this check authoritatively, so a preview-time
        // failure only means the preview cannot warn early; it must not sink it.
        const preview = stepsWithTimezone.map((step, index) => ({ id: `proposal-${index}`, action: step.action, params: step.params }))
        // A fixed event owns its time even if the model listed it after a flexible item.
        // Keep proposal ids stable so the saved workflow preserves the user's order.
        const priority = (step: typeof preview[number]) => (step.params as Record<string, unknown>).flexible === false ? 0 : 1
        const searchOrder = timing?.kind === 'loose' && !scheduleOverClashes && !approvedOverrideReason && preview.some(step => priority(step) === 0)
          ? [...preview].sort((a, b) => priority(a) - priority(b)) : preview
        const moved: string[] = []
        let proposalCheck = proposalIsConcrete
          ? await findBatchProposalConflicts(
            supabase,
            user.id,
            searchOrder, 7,
          ).catch(() => null)
          : null
        if (timing?.kind === 'loose' && !scheduleOverClashes && proposalCheck?.status !== 'checked') {
          return NextResponse.json({ stage: 'clarification', assistant_message: 'I could not verify alternative times. Please retry.' })
        }
        if (sharedCalendarId && proposalIsConcrete && proposalCheck?.status !== 'checked') {
          return NextResponse.json({ stage: 'clarification', assistant_message: 'I could not verify shared calendar availability. Please try again.' })
        }
        if (!scheduleOverClashes && !approvedOverrideReason && timing?.kind === 'loose' && proposalCheck?.status === 'checked') {
          for (const { index, slot } of clashChoices(proposalCheck, preview, schedulingPreferences)) {
            const params: Record<string, unknown> = preview[index].params
            if (!slot || params.flexible === false) continue
            moved.push(`Moved ${params.title} from ${params.date} ${params.start_time} to ${slot.date} ${slot.start_time}.`)
            Object.assign(params, slot)
          }
          if (moved.length || searchOrder !== preview) proposalCheck = await findBatchProposalConflicts(supabase, user.id, preview, 7)
          if (proposalCheck.status !== 'checked' || proposalCheck.unverifiedProviders.length) {
            return NextResponse.json({ stage: 'clarification', assistant_message: 'I could not verify alternative times. Please retry.' })
          }
        }
        if (!scheduleOverClashes && (defer || !approvedOverrideReason) && proposalCheck?.status === 'checked' && proposalCheck.conflicts.length > 0) {
          // Never present a busy time as open. Name the clash, and keep the
          // proposal as a planned batch so the owner can add it anyway with
          // one tap (AST-019), or by approving it in the conversation (AST-020).
          // When the owner already approved overlaps in this request, the
          // batch is pre-approved and the card is a normal confirmation.
          const publicConflicts = proposalCheck.conflicts.map((conflict) => {
            if (conflict.provider !== 'calendly') return conflict
            const { title: _privateTitle, ...safeConflict } = conflict
            return safeConflict
          })
          const conflictSummary = describeBatchConflicts(proposalCheck.conflicts, proposalCheck.windows)
          // Saving the batch is what makes the card possible; if it fails,
          // still name the clash (text only, as before) rather than error.
          const conflictWorkflowId = await createWorkflow(
            supabase,
            user.id,
            message,
            withOwnerOverride(proposalCheck.conflicts),
            { deferUntilBatchConfirmation: true },
          ).catch(() => null)
          if (!conflictWorkflowId) {
            return NextResponse.json({
              stage: 'clarification',
              code: 'BATCH_PROPOSAL_CONFLICT',
              assistant_message: [...moved, batchProposalMessage(stepsWithTimezone, { conflictSummary })].join('\n'),
              conflicts: publicConflicts,
            })
          }
          const { data: conflictSteps } = await supabase
            .from('workflow_steps')
            .select('*')
            .eq('workflow_id', conflictWorkflowId)
            .order('step_order', { ascending: true })
          if (approvedOverrideReason) {
            return NextResponse.json({
              stage: 'batch_proposal',
              code: 'BATCH_PROPOSAL_CONFLICT_APPROVED',
              assistant_message: batchProposalMessage(stepsWithTimezone, { conflictSummary, overlapApproved: true }),
              workflow_id: conflictWorkflowId,
              status: 'planning',
              steps: conflictSteps ?? [],
              awaiting_step: null,
              conflicts: publicConflicts,
              conflict_override: 'model',
              assumptions: proposedCreateSteps.map((step) => ({
                title: step.params.title,
                duration_minutes: proposalDurationMinutes(step),
              })),
            })
          }
          // `clarification` keeps older app builds (no Schedule anyway card)
          // showing this as text they can answer by typing; newer clients
          // render the card from `workflow_id` + `conflict_override_available`.
          return NextResponse.json({
            stage: 'clarification',
            code: 'BATCH_PROPOSAL_CONFLICT',
            assistant_message: [...moved, batchProposalMessage(stepsWithTimezone, { conflictSummary })].join('\n'),
            workflow_id: conflictWorkflowId,
            status: 'planning',
            steps: conflictSteps ?? [],
            conflicts: publicConflicts,
            clashes: clashChoices(proposalCheck, preview, schedulingPreferences),
            conflict_override_available: true,
          })
        }

        if (defer && proposalIsConcrete) {
          const workflowId = await createWorkflow(
            supabase,
            user.id,
            message,
            withOwnerOverride([]),
            { deferUntilBatchConfirmation: true },
          )
          const { data: steps } = await supabase
            .from('workflow_steps')
            .select('*')
            .eq('workflow_id', workflowId)
            .order('step_order', { ascending: true })

          return NextResponse.json({
            stage: 'batch_proposal',
            assistant_message: [...moved, batchProposalMessage(stepsWithTimezone, {
              conflictSummary: scheduleOverClashes && proposalCheck?.status === 'checked'
                ? describeBatchConflicts(proposalCheck.conflicts, proposalCheck.windows) : undefined,
              overlapApproved: scheduleOverClashes,
            })].join('\n'),
            workflow_id: workflowId,
            status: 'planning',
            steps: steps ?? [],
            awaiting_step: null,
            assumptions: proposedCreateSteps.map((step) => ({
              title: step.params.title,
              duration_minutes: proposalDurationMinutes(step),
            })),
          })
        }
      }

      const workflowId = await createWorkflow(
        supabase,
        user.id,
        message,
        withOwnerOverride([]),
      )

      const canCompleteInline = stepsWithTimezone.every((step) => [
        'check_availability',
        'resolve_contact',
        'create_event',
        'add_conferencing',
      ].includes(step.action))
      if (canCompleteInline) {
        const result = await runWorkflow(supabase, user.id, workflowId)
        return NextResponse.json({
          stage: 'workflow',
          assistant_message: result.status === 'completed'
            ? completedWorkflowMessage(result.steps, message)
            : describePausedWorkflow(result.steps, result.awaitingStep),
          workflow_id: workflowId,
          status: result.status,
          steps: result.steps,
          awaiting_step: result.awaitingStep,
          undo: result.status === 'completed' ? {
            available: true,
            expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          } : { available: false },
        })
      }

      try {
        await enqueueWorkflowDispatch(supabase, {
          workflowId,
          userId: user.id,
          action: 'run',
          payload: { source: 'assistant_schedule' },
        })
        await triggerWorkflowProcessor(req)

        const { data: steps } = await supabase
          .from('workflow_steps')
          .select('*')
          .eq('workflow_id', workflowId)
          .order('step_order', { ascending: true })

        return NextResponse.json({
          stage: 'workflow',
          assistant_message: 'The workflow was accepted and is still running.',
          workflow_id: workflowId,
          status: 'running',
          steps: steps ?? [],
          awaiting_step: null,
        })
      } catch (dispatchError) {
        const msg = dispatchError instanceof Error ? dispatchError.message : 'dispatch failed'
        if (!msg.toLowerCase().includes('row-level security')) {
          throw dispatchError
        }

        // Fallback for environments missing workflow_dispatch_jobs write policy.
        const result = await runWorkflow(supabase, user.id, workflowId)
        return NextResponse.json({
          stage: 'workflow',
          assistant_message: result.status === 'completed'
            ? completedWorkflowMessage(result.steps, message)
            : describePausedWorkflow(result.steps, result.awaitingStep),
          workflow_id: workflowId,
          status: result.status,
          steps: result.steps,
          awaiting_step: result.awaitingStep,
          dispatch_fallback: 'inline',
        })
      }
    }

    // ── Negotiate meeting branch ────────────────────────────────────────────
    const maybeNegotiate = negotiateIntentSchema.safeParse(parsed)
    if (maybeNegotiate.success) {
      const neg = normalizeBookingIntent(maybeNegotiate.data)
      if (timing?.day_part === 'night') neg.preferred_time_of_day = 'night'
      if (activeClarificationContract && contractResolvedBookingIntent) {
        await resolveClarificationContract(
          supabase,
          activeClarificationContract.id,
          buildBookingContractResolutionPayload(activeClarificationContract.contract_type, contractResolvedBookingIntent),
        ).catch(() => { })
      }

      if (timing?.kind === 'missing' && !neg.exact_time && neg.preferred_time_of_day === 'night') {
        const prompt = 'What time at night works for you?'
        const contract = await createClarificationContract(supabase, {
          userId: user.id, sessionId: resolvedSessionId, contractType: 'booking_preferred_window',
          prompt, payload: { ...neg }, expiresAt: new Date(Date.now() + BOOKING_CLARIFICATION_TTL_MS).toISOString(),
        })
        return NextResponse.json({ stage: 'clarification', assistant_message: prompt, time_options: [],
          clarification_contract: { id: contract.id, type: contract.contract_type, status: contract.status,
            session_id: contract.session_id, prompt, expires_at: contract.expires_at } })
      }

      // Resolve "with" — try as email first, then contact lookup
      let targetEmail = neg.with
      if (!targetEmail.includes('@')) {
        const contactResolution = await resolveContact(supabase, user.id, neg.with)

        if (contactResolution.resolved && contactResolution.contact.email) {
          targetEmail = contactResolution.contact.email
        } else {
          const prompt = buildBookingContactClarificationMessage({
            with: neg.with,
            candidate_contacts: contactResolution.resolved ? [] : contactResolution.candidates,
          })
          const clarificationContract = await createClarificationContract(supabase, {
            userId: user.id,
            sessionId: resolvedSessionId,
            contractType: 'booking_contact',
            prompt,
            payload: {
              ...neg,
              candidate_contacts: contactResolution.resolved ? [] : contactResolution.candidates ?? [],
            },
            expiresAt: new Date(Date.now() + BOOKING_CLARIFICATION_TTL_MS).toISOString(),
          })

          return NextResponse.json({
            stage: 'clarification',
            assistant_message: prompt,
            clarification_contract: {
              id: clarificationContract.id,
              type: clarificationContract.contract_type,
              status: clarificationContract.status,
              session_id: clarificationContract.session_id,
              prompt: clarificationContract.prompt,
              expires_at: clarificationContract.expires_at,
            },
          })
        }
      }

      if (!neg.duration_minutes) {
        const prompt = buildBookingDurationClarificationMessage({
          title: neg.title,
          with: targetEmail,
        })
        const clarificationContract = await createClarificationContract(supabase, {
          userId: user.id,
          sessionId: resolvedSessionId,
          contractType: 'booking_duration',
          prompt,
          payload: {
            ...neg,
            with: targetEmail,
          },
          expiresAt: new Date(Date.now() + BOOKING_CLARIFICATION_TTL_MS).toISOString(),
        })

        return NextResponse.json({
          stage: 'clarification',
          assistant_message: prompt,
          clarification_contract: {
            id: clarificationContract.id,
            type: clarificationContract.contract_type,
            status: clarificationContract.status,
            session_id: clarificationContract.session_id,
            prompt: clarificationContract.prompt,
            expires_at: clarificationContract.expires_at,
          },
        })
      }

      if ((neg.preferred_dates?.length ?? 0) === 0 && !neg.preferred_time_of_day && !neg.exact_time) {
        const prompt = buildBookingPreferredWindowClarificationMessage({
          title: neg.title,
          with: targetEmail,
        })
        const clarificationContract = await createClarificationContract(supabase, {
          userId: user.id,
          sessionId: resolvedSessionId,
          contractType: 'booking_preferred_window',
          prompt,
          payload: {
            ...neg,
            with: targetEmail,
          },
          expiresAt: new Date(Date.now() + BOOKING_CLARIFICATION_TTL_MS).toISOString(),
        })

        return NextResponse.json({
          stage: 'clarification',
          assistant_message: prompt,
          clarification_contract: {
            id: clarificationContract.id,
            type: clarificationContract.contract_type,
            status: clarificationContract.status,
            session_id: clarificationContract.session_id,
            prompt: clarificationContract.prompt,
            expires_at: clarificationContract.expires_at,
          },
        })
      }

      const result = await new NegotiationEngine(supabase).initiateMeetingNegotiation(user.id, targetEmail, {
        title: neg.title,
        durationMinutes: neg.duration_minutes,
        exactTime: neg.exact_time ?? undefined,
        preferredDates: neg.preferred_dates ?? [],
        preferredTimeOfDay: neg.preferred_time_of_day ?? undefined,
        location: neg.location ?? undefined,
        conferencing: neg.conferencing ?? undefined,
        urgency: neg.urgency,
        message: neg.message,
      }, { requireEmailConfirmation: true })

      // The server-authored receipt is the sole source of outcome language
      // (SYS-004). The model's promissory text ("I'll look for a time…") must
      // never replace what actually happened.
      switch (result.status) {
        case 'proposal_sent':
          return NextResponse.json({
            stage: 'negotiation_started',
            assistant_message: result.message,
            conversationId: result.conversationId,
            negotiationId: result.negotiationId,
          })
        case 'auto_accepted':
          return NextResponse.json({
            stage: 'negotiation_accepted',
            assistant_message: result.message,
            conversationId: result.conversationId,
          })
        case 'email_fallback':
          return NextResponse.json({
            stage: 'negotiation_fallback',
            assistant_message: result.message,
            fallbackEmail: targetEmail,
          })
        default:
          return NextResponse.json({
            stage: 'clarification',
            assistant_message: result.message,
          })
      }
    }

    // ── Study blocks branch — schedule N blocks later today without moving locked events ──
    if (isStudyBlocksAction(parsed) && studyBlocksNeedTaskSubjects(parsed)) {
      return NextResponse.json({
        stage: 'clarification',
        assistant_message: assistantMessage || 'Which tasks or subjects should I use for those study blocks?',
      })
    }

    const maybeStudyBlocks = studyBlocksIntentSchema.safeParse(parsed)
    const fallbackParsedStudyBlocks = !maybeStudyBlocks.success && fallbackStudyBlocksIntent
      ? studyBlocksIntentSchema.safeParse(fallbackStudyBlocksIntent)
      : null
    const resolvedStudyBlocks = maybeStudyBlocks.success
      ? maybeStudyBlocks.data
      : fallbackParsedStudyBlocks?.success
        ? fallbackParsedStudyBlocks.data
        : undefined
    if (resolvedStudyBlocks) {
      const studyBlocksIntent = resolvedStudyBlocks

      // No subjects named ("schedule 2 study blocks tonight") → derive them
      // from open assignments, most urgent first (overdue, then nearest due).
      // Covers the regex-fallback path; the LLM path is handled earlier via
      // applyTaskSubjectsToStudyBlocksIntent.
      let subjectsFromAssignments = false
      if (studyBlocksIntent.subjects.length === 0) {
        const derived = await loadTaskSubjectsForStudyBlocks(
          supabase,
          user.id,
          Math.min(studyBlocksIntent.block_count, 8),
        )
        if (derived.length > 0) {
          studyBlocksIntent.subjects = derived
          subjectsFromAssignments = true
        }
      }

      if (!studyBlocksIntent.duration_minutes) {
        const prompt = assistantMessage || buildStudyBlocksClarificationMessage(
          studyBlocksIntent.subjects,
          studyBlocksIntent.block_count,
        )
        const clarificationContract = await createClarificationContract(supabase, {
          userId: user.id,
          sessionId: resolvedSessionId,
          contractType: 'study_blocks_duration',
          prompt,
          payload: studyBlocksIntent as unknown as Record<string, unknown>,
          expiresAt: buildStudyBlocksDeadline(today).toISOString(),
        })

        return NextResponse.json({
          stage: 'clarification',
          assistant_message: prompt,
          clarification_contract: {
            id: clarificationContract.id,
            type: clarificationContract.contract_type,
            status: clarificationContract.status,
            session_id: clarificationContract.session_id,
            prompt: clarificationContract.prompt,
            expires_at: clarificationContract.expires_at,
          },
        })
      }

      const planningDeadline = buildStudyBlocksDeadline(today)
      const nowIso = new Date().toISOString()
      const deadlineIso = planningDeadline.toISOString()

      const [userEventsResult, externalEventsResult] = await Promise.all([
        supabase
          .from('user_events')
          .select('start_time, end_time')
          .eq('user_id', user.id)
          .in('status', ['confirmed', 'scheduled', 'tentative', 'locked'])
          .gte('start_time', nowIso)
          .lte('end_time', deadlineIso),
        supabase
          .from('external_events')
          .select('start_time, end_time')
          .eq('is_stale', false)
          .or(ACTIVE_EVENT_FILTER)
          .eq('user_id', user.id)
          .gte('start_time', nowIso)
          .lte('end_time', deadlineIso),
      ])

      const existingEvents = [
        ...(userEventsResult.data ?? []),
        ...(externalEventsResult.data ?? []),
      ]

      let blocks = generateStudyBlocks({
        dueDate: planningDeadline,
        estimatedHours: (studyBlocksIntent.block_count * studyBlocksIntent.duration_minutes) / 60,
        existingEvents,
        preferences: {
          ...DEFAULT_PREFERENCES,
          preferredBlockMinutes: studyBlocksIntent.duration_minutes,
          bufferMinutes: schedulingPreferences.bufferMinutes,
        },
        timezoneOffsetMinutes: getTimezoneOffsetMinutes(userTimezone),
      })

      if (blocks.length > studyBlocksIntent.block_count) {
        blocks = blocks.slice(0, studyBlocksIntent.block_count)
      }

      const labeledBlocks = assignSubjectsToStudyBlocks(
        blocks,
        studyBlocksIntent.subjects,
        studyBlocksIntent.duration_minutes,
      )

      const foundCount = labeledBlocks.length
      const requestedCount = studyBlocksIntent.block_count
      const assignmentNote = subjectsFromAssignments && studyBlocksIntent.subjects.length > 0
        ? ` I picked your most urgent assignments: ${studyBlocksIntent.subjects.join(', ')}.`
        : ''
      const defaultMessage = foundCount === 0
        ? `I couldn't find enough free time later today around your current schedule and Canvas events.`
        : foundCount === requestedCount
          ? `I found ${foundCount} study block${foundCount !== 1 ? 's' : ''} later today around your current schedule.${assignmentNote}`
          : `I found ${foundCount} of ${requestedCount} study block${requestedCount !== 1 ? 's' : ''} later today around your current schedule.${assignmentNote}`

      if (activeClarificationContract && contractResolvedStudyBlocksIntent) {
        await resolveClarificationContract(supabase, activeClarificationContract.id, {
          duration_minutes: studyBlocksIntent.duration_minutes,
          action: 'study_blocks',
        }).catch(() => { })
      }

      return NextResponse.json({
        stage: 'proposed_multi',
        assistant_message: assistantMessage || defaultMessage,
        intent: studyBlocksIntent,
        blocks: labeledBlocks,
        clarification_contract: activeClarificationContract ? {
          id: activeClarificationContract.id,
          type: activeClarificationContract.contract_type,
          status: 'resolved',
          session_id: activeClarificationContract.session_id,
        } : null,
      })
    }

    if (topAction === 'ask_clarification') {
      const clarification = parsed as { missing_fields?: unknown; time_options?: unknown; partial_event?: { title?: unknown; date?: unknown } | null }
      const missing = missingDetailsFrom(clarification.missing_fields)
      return NextResponse.json(clarificationPayload({
        message,
        history,
        modelMessage: assistantMessage,
        modelTimeOptions: clarification.time_options,
        missing: missing.length === 0 && needsTimeClarification(message) ? ['time'] : missing,
        subject: typeof clarification.partial_event?.title === 'string' ? clarification.partial_event.title : null,
        targetDate: typeof clarification.partial_event?.date === 'string' ? clarification.partial_event.date : null,
        windows: assistantFreeWindows,
        timezone: userTimezone,
      }))
    }

    // ── Study plan branch ────────────────────────────────────────────────────
    const maybeStudyPlan = studyPlanIntentSchema.safeParse(parsed)
    if (maybeStudyPlan.success) {
      const studyIntent = maybeStudyPlan.data

      const dueDate = new Date(studyIntent.due_date_iso)

      // Fetch existing events in the planning window to avoid conflicts
      const nowIso = new Date().toISOString()
      const dueIso = dueDate.toISOString()

      const [userEventsResult, externalEventsResult] = await Promise.all([
        supabase
          .from('user_events')
          .select('start_time, end_time')
          .eq('user_id', user.id)
          .in('status', ['confirmed', 'scheduled', 'tentative', 'locked'])
          .gte('start_time', nowIso)
          .lte('end_time', dueIso),
        supabase
          .from('external_events')
          .select('start_time, end_time')
          .eq('is_stale', false)
          .or(ACTIVE_EVENT_FILTER)
          .eq('user_id', user.id)
          .gte('start_time', nowIso)
          .lte('end_time', dueIso),
      ])

      const allEvents = [
        ...(userEventsResult.data ?? []),
        ...(externalEventsResult.data ?? []),
      ]

      const blocks = generateStudyBlocks({
        dueDate,
        estimatedHours: studyIntent.estimated_hours,
        existingEvents: allEvents,
        preferences: {
          ...DEFAULT_PREFERENCES,
          bufferMinutes: schedulingPreferences.bufferMinutes,
          maxDailyStudyHours: Math.min(
            DEFAULT_PREFERENCES.maxDailyStudyHours,
            schedulingPreferences.maxDailyScheduledHours,
          ),
        },
        timezoneOffsetMinutes: getTimezoneOffsetMinutes(userTimezone),
      })

      return NextResponse.json({
        stage: 'proposed_multi',
        assistant_message: assistantMessage,
        intent: studyIntent,
        blocks,
      })
    }

    // ── Send email branch — never auto-sends, returns for UI confirmation ───
    const maybeSendEmail = sendEmailIntentSchema.safeParse(parsed)
    if (maybeSendEmail.success) {
      const senderName = getMailAgentSenderName(user)
      return NextResponse.json({
        stage: 'email_send_confirm',
        assistant_message: assistantMessage || `Ready to send email to ${maybeSendEmail.data.to.join(', ')}. Choose a provider to send.`,
        sendIntent: {
          ...maybeSendEmail.data,
          body: replaceEmailSignaturePlaceholder(maybeSendEmail.data.body, senderName),
        },
      })
    }

    // ── Email draft branch ────────────────────────────────────────────────────
    const maybeDraftEmail = draftEmailIntentSchema.safeParse(parsed)
    if (maybeDraftEmail.success) {
      const senderName = getMailAgentSenderName(user)
      return NextResponse.json({
        stage: 'email_draft',
        assistant_message: assistantMessage,
        draft: {
          ...maybeDraftEmail.data,
          body: replaceEmailSignaturePlaceholder(maybeDraftEmail.data.body, senderName),
        },
      })
    }

    // ── Single-event branch ───────────────────────────────────────────────────
    let intent: ReturnType<typeof parseScheduleIntent>
    try {
      intent = parseScheduleIntent(parsed)
    } catch {
      console.error('[schedule.llm]', {
        category: 'intent_schema_mismatch',
        parsedType: Array.isArray(parsed) ? 'array' : typeof parsed,
      })
      if (needsTimeClarification(message) || looksLikeMultiItemSchedulingRequest(message)) {
        const draft = (parsed as { event?: { title?: unknown; date?: unknown } } | null)?.event
        return NextResponse.json(clarificationPayload({
          message, history, missing: ['time'], windows: assistantFreeWindows, timezone: userTimezone,
          subject: typeof draft?.title === 'string' ? draft.title : null,
          targetDate: typeof draft?.date === 'string' ? draft.date : null,
        }))
      }
      // AST-012: when the form check can name the blank, ask for exactly that.
      const missingDetails = missingCreateDetails(parsed)
      if (missingDetails.length > 0) {
        const draft = (parsed as { event?: { title?: unknown; date?: unknown } } | null)?.event
        return NextResponse.json(clarificationPayload({
          // Only the model's own question may stand in for ours; "Sure!" asks nothing.
          message, history, modelMessage: assistantMessage.includes('?') ? assistantMessage : '', missing: missingDetails,
          windows: assistantFreeWindows, timezone: userTimezone,
          subject: typeof draft?.title === 'string' && draft.title.trim() ? draft.title : null,
          targetDate: typeof draft?.date === 'string' ? draft.date : null,
        }))
      }
      // Return a user-friendly clarification instead of a raw 400
      return NextResponse.json({
        stage: 'clarification',
        assistant_message: safeUncommittedMessage(assistantMessage, "I wasn't able to process that. Could you rephrase your request?"),
      })
    }

    if (intent.action === 'create') {
      if (assistantCalendarResolution.kind === 'clarification') {
        return NextResponse.json({
          stage: 'clarification',
          code: assistantCalendarResolution.code,
          assistant_message: assistantCalendarResolution.message,
        })
      }
      intent = {
        ...intent,
        event: {
          ...intent.event,
          // Server-owned routing decision: ignore any model-supplied id unless
          // the current user message explicitly resolved to that calendar.
          shared_calendar_id: assistantCalendarResolution.destination.sharedCalendarId,
        },
      }
    }

    if (intent.action === 'create' || intent.action === 'update') {
      intent = applyMeetingLinkFlags(intent)

      if (intent.action === 'create'
        && intent.event.shared_calendar_id
        && requestedConferencingType(intent)) {
        const message = 'Shared ScholarCal events cannot create a Google Meet, Teams, or Zoom replica. Use Personal for conferencing, or create the shared event without a video link.'
        return NextResponse.json({
          stage: 'conferencing_unavailable',
          code: 'SHARED_CALENDAR_CONFERENCING_UNSUPPORTED',
          error: message,
          assistant_message: message,
        }, { status: 409 })
      }

      // Zoom scheduling is intentionally fail-closed until the provider is
      // production-ready. Do not create a plain event and imply that the
      // requested Zoom meeting exists.
      if (requestedConferencingType(intent) === 'zoom') {
        const message = 'Zoom meeting creation is still in progress. Nothing was scheduled; use Google Meet or Microsoft Teams for now.'
        return NextResponse.json({
          stage: 'conferencing_unavailable',
          code: 'ZOOM_MEETING_CREATION_IN_PROGRESS',
          error: message,
          assistant_message: message,
        }, { status: 409 })
      }
    }

    // An explicit imperative in the current raw message is already human
    // authorization to add a safe, single-event update to Google/Outlook. Use
    // the same confirmation executor (command receipt, idempotency, replica
    // propagation) without making the user approve the same instruction twice.
    if (intent.action === 'update'
      && explicitlyAuthorizesImmediateProviderUpdate(intent, message)
      && await isImmediateProviderUpdateEligible(supabase, user.id, intent.event.id)) {
      return commitExplicitProviderUpdate(
        req,
        intent,
        body.command_id ?? crypto.randomUUID(),
      )
    }

    if (intent.action !== 'create') {
      const fallback = intent.action === 'update'
        ? `Ready to update "${intent.event.title ?? 'this event'}". Please confirm the change.`
        : `Ready to cancel "${intent.event.title ?? 'this event'}". Please confirm the cancellation.`
      return NextResponse.json({
        stage: 'proposed',
        assistant_message: safeUncommittedMessage(assistantMessage, fallback),
        requiresConfirmation: true,
        intent,
      })
    }

    const { start, end } = validateIntentTimes(intent, userTimezone)

    if (isDirectWrite(intent)) {
      const commandId = body.command_id ?? crypto.randomUUID()
      // Replays must not depend on a second provider availability read. Once a
      // command has a durable receipt, return it even if Google or Microsoft is
      // temporarily unavailable during the retry.
      const completedCommand = await findCompletedEventCommand(supabase, {
        idempotencyKey: commandId,
        operation: 'create',
      })
      if (completedCommand) {
        return NextResponse.json({
          stage: 'confirmed',
          idempotent: true,
          eventId: completedCommand.eventId,
          receipt: completedCommand.receipt,
          assistant_message: 'That scheduling command was already completed. No duplicate event was created.',
        })
      }
      const sharedCalendarId = intent.event.shared_calendar_id ?? null
      let scholarCalDestinationName = 'Personal'
      if (sharedCalendarId) {
        const destination = await resolveWritableCalendarDestination(supabase, user.id, sharedCalendarId)
        if (!destination.ok) {
          return NextResponse.json({
            stage: 'clarification',
            code: destination.code,
            assistant_message: destination.message,
          }, { status: 403 })
        }
        scholarCalDestinationName = destination.destination.name
      }
      const reminderSchedule = new AssistantReminderPolicy().resolve(intent.event, userTimezone)

      const recurrenceOccurrences = intent.event.recurrence_rule
        ? expandCoreRecurrence({
          firstDate: intent.event.date,
          startTime: intent.event.start_time ?? '00:00',
          endTime: intent.event.end_time ?? '00:00',
          timezone: userTimezone,
          allDay: intent.event.all_day,
          recurrenceRule: intent.event.recurrence_rule,
        })
        : [{
          date: intent.event.date,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          all_day: intent.event.all_day,
        }]

      // All-day and multi-day entries (trips, holidays, deadlines) occupy no
      // clock time: they must not be blocked by timed provider busy windows,
      // and a span covering many days would otherwise collide with everything.
      const availabilityChecks: Awaited<ReturnType<typeof checkLiveAvailability>>[] = []
      if (!sharedCalendarId && intent.event.all_day !== true) {
        for (const occurrence of recurrenceOccurrences) {
          availabilityChecks.push(await checkLiveAvailability(supabase, user.id, {
            start: new Date(occurrence.start_time),
            end: new Date(occurrence.end_time),
          }))
        }
      }
      const availabilityVerification = sharedCalendarId || intent.event.all_day === true
        ? 'not_required'
        : availabilityChecks.every((check) => check.verified)
          ? 'verified'
          : 'overridden'
      const providerConflicts = availabilityChecks.flatMap((check) => check.conflicts)
      // AST-020: an overlap the owner approved in this request (reported by
      // the model, quote verified) is written, not refused again.
      if (providerConflicts.length > 0 && !scheduleOverClashes && !approvedOverrideReason) {
        const preview = [{ id: 'proposal-0', action: 'create_event', params: { ...intent.event, timezone: userTimezone } }]
        const check = await findBatchProposalConflicts(supabase, user.id, preview, 7).catch(() => null)
        const slot = check?.status === 'checked' ? clashChoices(check, preview, schedulingPreferences)[0]?.slot : undefined
        const alternative = slot && batchStepWindow({ ...preview[0], params: { ...preview[0].params, ...slot } })
        return NextResponse.json({
          stage: 'conflict',
          code: 'LIVE_PROVIDER_CONFLICT',
          assistant_message: 'That time is busy on a selected calendar. Nothing was scheduled.',
          message: 'That time is busy on a selected calendar. Nothing was scheduled.',
          intent,
          suggested_time: alternative ? {
            timezone: userTimezone,
            start: alternative.start.toISOString(), end: alternative.end.toISOString(),
            display: `${slot?.date} ${slot?.start_time}`,
          } : undefined,
          conflicts: providerConflicts,
          availability: availabilityChecks,
        }, { status: 409 })
      }

      let destinationResolution: Awaited<ReturnType<typeof resolveCalendarDestinations>>
      const requestedProviders = Array.from(new Set([
        ...intent.event.target_providers,
        ...(intent.addMeet ? ['google' as const] : []),
        ...(intent.addTeams ? ['microsoft' as const] : []),
      ]))
      try {
        destinationResolution = sharedCalendarId
          ? {
              calendars: [],
              mode: 'scholarcal_only',
              warnings: [],
              unsatisfiedDestinationCount: 0,
            }
          : await resolveCalendarDestinations(supabase, user.id, {
              calendarIds: intent.event.target_calendar_ids,
              providers: requestedProviders,
            })
      } catch (error) {
        destinationResolution = {
          calendars: [],
          mode: intent.event.target_calendar_ids.length > 0
            ? 'explicit_calendars'
            : requestedProviders.length > 0
              ? 'explicit_providers'
              : 'scholarcal_only',
          warnings: [error instanceof Error ? error.message : 'External calendar destinations could not be resolved.'],
          unsatisfiedDestinationCount: requestedProviders.length > 0
            ? requestedProviders.length
            : intent.event.target_calendar_ids.length,
        }
      }

      const commandClaim = await claimEventCommand(supabase, {
        idempotencyKey: commandId,
        operation: 'create',
        ...(auth.authMode === 'api_key' ? { trustedUserId: user.id } : {}),
      })
      if (commandClaim.state === 'in_progress') {
        return NextResponse.json({
          stage: 'command_in_progress',
          code: 'COMMAND_IN_PROGRESS',
          assistant_message: 'That scheduling command is already being processed. No duplicate was created.',
        }, { status: 409 })
      }
      if (commandClaim.state === 'replayed') {
        return NextResponse.json({
          stage: 'confirmed',
          idempotent: true,
          eventId: commandClaim.eventId,
          receipt: commandClaim.receipt,
          assistant_message: 'That scheduling command was already completed. No duplicate event was created.',
        })
      }
      const commandClaimedReliably = !commandClaim.compatibilityMode

      const commitResult = await commitEvent(supabase, {
        userId: user.id,
        title: intent.event.title,
        description: intent.event.description ?? null,
        location: intent.event.location ?? null,
        color: intent.event.color ?? null,
        tags: intent.event.tags ?? [],
        reminder_schedule: reminderSchedule,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        all_day: intent.event.all_day,
        recurrence_rule: intent.event.recurrence_rule,
        sharedCalendarId,
        checkSharedConflicts: true,
        occurrences: recurrenceOccurrences.map((occurrence) => ({
          start_time: occurrence.start_time,
          end_time: occurrence.end_time,
        })),
        commandId,
        timezone: userTimezone,
        availabilityVerification,
        source: 'ai',
        ...(scheduleOverClashes || approvedOverrideReason ? { force: true } : {}),
        // Conferencing is created on the selected provider replica so a Meet
        // or Teams request cannot create a second, hidden provider event.
        addMeet: false,
        addZoom: intent.addZoom ?? false,
        addTeams: false,
      })

      if (!commitResult.success && commitResult.conflict) {
        if (commandClaimedReliably) {
          await failEventCommand(supabase, { idempotencyKey: commandId, error: 'Schedule conflict detected' })
        }
        // Build a descriptive conflict message with event names and times
        const conflictList = (commitResult.conflicts as Array<{ title: string; start_time: string; end_time: string }>)
        const timeFormat: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: userTimezone }
        const conflictDescriptions = conflictList.map(c => {
          const cStart = new Date(c.start_time).toLocaleTimeString('en-US', timeFormat)
          const cEnd = new Date(c.end_time).toLocaleTimeString('en-US', timeFormat)
          return `"${c.title}" (${cStart}–${cEnd})`
        })

        if (sharedCalendarId) {
          const steps = [{ action: 'create_event' as const, params: {
            ...intent.event, timezone: userTimezone, shared_calendar_id: sharedCalendarId,
          } }]
          const preview = steps.map(step => ({ ...step, id: 'proposal-0' }))
          const check = await findBatchProposalConflicts(supabase, user.id, preview, 7)
          const clashes = check.status === 'checked' ? clashChoices(check, preview, schedulingPreferences) : []
          const workflowId = await createWorkflow(supabase, user.id, message, steps, { deferUntilBatchConfirmation: true })
          const { data } = await supabase.from('workflow_steps').select('*').eq('workflow_id', workflowId).order('step_order')
          return NextResponse.json({
            stage: 'clarification', code: 'BATCH_PROPOSAL_CONFLICT', workflow_id: workflowId,
            status: 'planning', conflict_override_available: true, steps: data ?? [], conflicts: conflictList,
            clashes: clashes.length ? clashes : undefined,
            assistant_message: batchProposalMessage(steps, { conflictSummary: conflictDescriptions.join(' and ') }),
          })
        }

        // Load every active local event in the bounded search window. If this
        // read fails, do not guess: a suggested slot must be rechecked against
        // the complete known local busy set before it is shown to the user.
        const alternativeSearchEnd = new Date(
          start.getTime() + DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS * 24 * 60 * 60 * 1000,
        )
        const { data: localBusy, error: localBusyError } = await (supabase as any)
          .from('user_events')
          .select('id, start_time, end_time')
          .eq('user_id', user.id)
          .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
          .lt('start_time', alternativeSearchEnd.toISOString())
          .gt('end_time', start.toISOString())
          .order('start_time', { ascending: true })

        const suggestedTime = localBusyError
          ? null
          : findConflictAlternative(
            start,
            end,
            [...conflictList, ...((localBusy ?? []) as Array<{ start_time: string; end_time: string }>)],
            { timezone: userTimezone },
          )

        const conflictSummary = conflictDescriptions.length > 0
          ? conflictDescriptions.join(' and ')
          : 'another event at that time'
        const conflictMsg = suggestedTime
          ? `That conflicts with ${conflictSummary}. Would you like to schedule at ${suggestedTime.display} instead, or schedule anyway?`
          : `That conflicts with ${conflictSummary}. Choose another time, or schedule anyway.`

        return NextResponse.json({
          stage: 'conflict',
          assistant_message: conflictMsg,
          message: conflictMsg,
          intent,
          conflicts: conflictList,
          ...(suggestedTime ? { suggested_time: { ...suggestedTime, timezone: userTimezone } } : {}),
        }, { status: 409 })
      }

      if (!commitResult.success) {
        if (commandClaimedReliably) {
          await failEventCommand(supabase, { idempotencyKey: commandId, error: commitResult.error })
        }
        return NextResponse.json({ error: commitResult.error }, { status: 500 })
      }

      let destinations = [] as Awaited<ReturnType<typeof createProviderReplicas>>
      let providerOperationFailed = false
      if (destinationResolution.calendars.length > 0) {
        try {
          destinations = await createProviderReplicas(supabase, {
            userId: user.id,
            commandId,
            event: commitResult.event,
            calendars: destinationResolution.calendars,
            timezone: userTimezone,
            attendees: intent.event.participants.filter((participant) => participant.includes('@')),
            color: intent.event.color,
            reminderMinutes: intent.event.reminder_minutes,
            addMeet: intent.addMeet,
            addTeams: intent.addTeams,
          })
        } catch (error) {
          providerOperationFailed = true
          destinationResolution.warnings.push(error instanceof Error ? error.message : 'Provider replication failed.')
        }
      }

      const receiptWarnings = [
        ...destinationResolution.warnings,
        ...(commitResult.reminderError ? [`Reminder scheduling failed: ${commitResult.reminderError}`] : []),
        ...(commitResult.auditError ? [`Audit write failed: ${commitResult.auditError}`] : []),
      ]
      const receipt = {
        operation_id: commandId,
        event_id: commitResult.eventId,
        version: commitResult.event.version ?? 1,
        state: providerOperationFailed
          || Boolean(commitResult.reminderError)
          || Boolean(commitResult.auditError)
          || (destinationResolution.unsatisfiedDestinationCount ?? 0) > 0
          || destinations.length < destinationResolution.calendars.length
          || destinations.some((destination) => destination.state !== 'synced')
          ? 'partially_synced'
          : 'committed',
        // If live verification missed a provider, the event still commits but
        // the receipt records that availability was overridden.
        availability_verification: availabilityVerification,
        destination_mode: destinationResolution.mode,
        scholarcal_calendar: {
          id: sharedCalendarId ?? 'personal',
          name: scholarCalDestinationName,
          kind: sharedCalendarId ? 'shared' : 'personal',
        },
        unsatisfied_destinations: destinationResolution.unsatisfiedDestinationCount ?? 0,
        destinations,
        ...(webLookupAudit ? { web_lookup: webLookupAudit } : {}),
        reminders: {
          requested: reminderSchedule?.length ?? normalizeReminderSchedule(commitResult.event.reminder_schedule as never).length,
          state: commitResult.reminderError ? 'failed' : (reminderSchedule?.length ?? normalizeReminderSchedule(commitResult.event.reminder_schedule as never).length) > 0 ? 'scheduled' : 'not_requested',
        },
        recurrence: intent.event.recurrence_rule
          ? { rule: intent.event.recurrence_rule, occurrence_count: recurrenceOccurrences.length }
          : null,
        warnings: receiptWarnings,
      }
      const conferencing = destinations.find((destination) => destination.conferencing)?.conferencing
        ?? commitResult.conferencing

      const { error: receiptError } = await (supabase as any).from('event_commands').upsert({
        user_id: user.id,
        user_event_id: commitResult.eventId,
        idempotency_key: commandId,
        operation: 'create',
        status: receipt.state,
        receipt,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,idempotency_key' })
      if (receiptError) {
        receipt.warnings.push(`Receipt persistence failed: ${receiptError.message}`)
        if (commandClaimedReliably) {
          await failEventCommand(supabase, { idempotencyKey: commandId, error: receiptError.message })
        }
      }

      // Build an enrichment hint — only suggest fields that were NOT supplied
      const missingOptional: string[] = []
      if (!intent.event.location) missingOptional.push('location')
      if (!(reminderSchedule?.length ?? normalizeReminderSchedule(commitResult.event.reminder_schedule as never).length)) missingOptional.push('a reminder')
      if (!intent.event.color) missingOptional.push('a color')
      if (!(intent.event.tags ?? []).length) missingOptional.push('tags')
      const enrichmentHint = missingOptional.length > 0
        ? `Want to add ${missingOptional.slice(0, 2).join(' or ')}?`
        : null

      const normalizedIntent = {
        title: intent.event.title,
        start_time_iso: start.toISOString(),
        end_time_iso: end.toISOString(),
        addMeet: intent.addMeet ?? false,
        addZoom: intent.addZoom ?? false,
        addTeams: intent.addTeams ?? false,
        shared_calendar_id: sharedCalendarId,
      }

      // AST-018: say what was created and when, and ask about a reminder when
      // the event has none.
      const confirmation = confirmCreatedEvent({
        event: { title: intent.event.title, startIso: start.toISOString(), allDay: intent.event.all_day },
        placement: sharedCalendarId
          ? `on “${scholarCalDestinationName}”`
          : destinations.length > 0 && destinations.every((destination) => destination.state === 'synced')
            ? `in ScholarCal and synced to ${destinations.map((destination) => destination.calendar_name).join(' and ')}`
            : 'in ScholarCal',
        warnings: sharedCalendarId || (destinations.length > 0 && destinations.every((destination) => destination.state === 'synced'))
          ? []
          : receiptWarnings,
        hasReminder: receipt.reminders.requested > 0,
        timezone: userTimezone,
        now: requestNow,
      })

      return NextResponse.json({
        stage: 'confirmed',
        assistant_message: confirmation.message,
        // For clients that show their own reminder control after this line.
        confirmation_message: confirmation.statement,
        eventId: commitResult.eventId,
        receipt,
        enrichment_hint: enrichmentHint,
        normalized: normalizedIntent,
        message: buildConfirmMessage(
          { title: intent.event.title, start_time: start.toISOString() },
          conferencing
        ),
        conferencing,
        ...(webLookupAudit ? { web_lookup: webLookupAudit } : {}),
      })
    }

    // Future underspecified create path.
    return NextResponse.json({
      stage: 'proposed',
      assistant_message: safeUncommittedMessage(assistantMessage, 'Please confirm this event before I schedule it.'),
      requiresConfirmation: true,
      intent,
      normalized: {
        start_time_iso: start.toISOString(),
        end_time_iso: end.toISOString(),
      },
    })
  } catch (error: unknown) {
    if (error instanceof CreditError) return error.response()
    const msg = error instanceof Error ? error.message : 'Failed to propose schedule'
    console.error('[schedule.error]', {
      category: 'request_failed',
      message: msg,
    })
    if (needsTimeClarification(scheduleMessage) || looksLikeMultiItemSchedulingRequest(scheduleMessage)) {
      return NextResponse.json(clarificationPayload({ message: scheduleMessage, missing: ['time'] }))
    }
    return NextResponse.json({ error: msg }, { status: 400 })
  } finally {
    await hold?.release()
  }
}
