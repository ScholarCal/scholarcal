/**
 * Owner-approved conflict overrides for assistant scheduling (AST-019, AST-020).
 *
 * A proposal that overlaps the owner's calendar is shown, not refused. The
 * owner approves the overlap with one tap ("Schedule anyway", AST-019), or in
 * the conversation (AST-020). In the conversation it is the scheduling model
 * that decides whether the owner approved: its reply carries
 * `override_conflicts: true` with `override_reason`, the owner's own words.
 * The server only checks that those words really are the owner's, from the
 * request being scheduled, before it acts on them.
 */

import { openRequestUserTurns, type ConversationTurn } from '@/lib/assistant/openRequest'

/** Where the owner's approval of an overlap came from. */
export type ConflictOverrideSource = 'button' | 'model' | 'setting'

/** Durable record stored on each approved create_event step's params. */
export type ConflictOverrideRecord = {
  approved: true
  source: ConflictOverrideSource
  approved_at: string
  /** The owner's words the model quoted as the approval (source `model`). */
  reason?: string
  conflicts: Array<{ title: string | null; start: string | null; end: string | null }>
}

/** What the model claimed in its reply envelope. */
export type ModelConflictOverrideClaim = {
  reason: string
}

/**
 * Shared phrase of both conflict-proposal templates. The server recognises its
 * own previous reply by it, so the templates in `batchProposalMessage` must
 * keep it.
 */
const CONFLICT_PROPOSAL_PATTERN = /\bclash(?:es)? with your calendar\b/i

export function isConflictProposalTurn(content: string | null | undefined): boolean {
  return typeof content === 'string' && CONFLICT_PROPOSAL_PATTERN.test(content)
}

/** The assistant's last turn, if the history ends with one. */
export function lastAssistantTurn(history: readonly ConversationTurn[]): string | null {
  const last = history[history.length - 1]
  return last && last.role === 'assistant' ? last.content : null
}

// ── The model's claim ───────────────────────────────────────────────────────

const MAX_OVERRIDE_REASON_CHARS = 300

/**
 * Reads `override_conflicts` / `override_reason` from the model's reply
 * envelope. Anything but `true` with a non-empty reason is no claim.
 */
export function readModelConflictOverride(envelope: Record<string, unknown> | null | undefined): ModelConflictOverrideClaim | null {
  if (!envelope || envelope.override_conflicts !== true) return null
  const reason = typeof envelope.override_reason === 'string' ? envelope.override_reason.trim() : ''
  if (!reason) return null
  return { reason: reason.slice(0, MAX_OVERRIDE_REASON_CHARS) }
}

function normalizeForQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripQuoteMarks(text: string): string {
  return text.replace(/^["'\u201C\u2018\s]+|["'\u201D\u2019.!?,\s]+$/g, '')
}

/**
 * The model's approval counts only when its quoted reason is the owner's own
 * words from the request being scheduled: the owner's latest message, or the
 * owner's turns of the open request (`AST-017`). After a clash is named the
 * open request has closed (the clash reply asks no question), so then only the
 * latest message can carry the approval. Words from an earlier, finished
 * request, from the assistant, or invented by the model are refused.
 * Returns the reason to record, or null.
 */
export function acceptModelConflictOverride(
  claim: ModelConflictOverrideClaim | null,
  message: string,
  history: readonly ConversationTurn[],
): string | null {
  if (!claim) return null
  const quote = normalizeForQuote(stripQuoteMarks(claim.reason))
  if (quote.length < 2) return null
  const ownerWords = [message, ...openRequestUserTurns(history).map((turn) => turn.content)]
  return ownerWords.some((text) => normalizeForQuote(text).includes(quote)) ? claim.reason : null
}

// ── Step params ─────────────────────────────────────────────────────────────

type StepLike = { action: string; params: Record<string, unknown> | null }

/** Keys only the server may set on a step. Stripped from model output. */
const SERVER_ONLY_PARAM_KEYS = ['conflict_override'] as const

export function stripServerOnlyStepParams(params: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...params }
  for (const key of SERVER_ONLY_PARAM_KEYS) delete copy[key]
  return copy
}

export function hasApprovedConflictOverride(params: Record<string, unknown> | null | undefined): boolean {
  const record = params?.conflict_override as Partial<ConflictOverrideRecord> | undefined
  return params?.force === true && record?.approved === true
}

/** True when every create_event step already carries an approved override. */
export function everyCreateStepApproved(steps: readonly StepLike[]): boolean {
  const creates = steps.filter((step) => step.action === 'create_event')
  return creates.length > 0 && creates.every((step) => hasApprovedConflictOverride(step.params))
}

function conflictSummaryFor(conflict: Record<string, unknown>) {
  return {
    title: typeof conflict.title === 'string' ? conflict.title : null,
    start: typeof conflict.start === 'string'
      ? conflict.start
      : typeof conflict.start_time === 'string' ? conflict.start_time : null,
    end: typeof conflict.end === 'string'
      ? conflict.end
      : typeof conflict.end_time === 'string' ? conflict.end_time : null,
  }
}

export function buildConflictOverrideRecord(
  source: ConflictOverrideSource,
  conflicts: ReadonlyArray<Record<string, unknown>>,
  now: Date = new Date(),
  reason?: string,
): ConflictOverrideRecord {
  return {
    approved: true,
    source,
    approved_at: now.toISOString(),
    ...(reason ? { reason } : {}),
    conflicts: conflicts.map(conflictSummaryFor),
  }
}

/**
 * The params a create_event step runs with once the owner approved its
 * overlap: `force` makes commitEvent skip its conflict check (the same flag the
 * per-step "Schedule anyway" already sets), and the record says who approved
 * it and what it overlapped.
 */
export function withConflictOverride(
  params: Record<string, unknown>,
  record: ConflictOverrideRecord,
): Record<string, unknown> {
  // An earlier approval stays the record of why; a later one does not
  // overwrite it.
  if (hasApprovedConflictOverride(params)) return params
  return { ...params, force: true, conflict_override: record }
}

/** Conflicts attributed to one proposal step (`proposed_step_id`). */
export function conflictsForStep(
  conflicts: ReadonlyArray<Record<string, unknown>>,
  stepId: string,
): Array<Record<string, unknown>> {
  return conflicts.filter((conflict) => conflict.proposed_step_id === stepId)
}

/**
 * The pending proposal the owner is answering: every create_event title of
 * the workflow appears in the assistant's conflict reply. Guards against
 * confirming a different, older proposal.
 */
export function proposalMatchesTurn(steps: readonly StepLike[], content: string): boolean {
  const titles = steps
    .filter((step) => step.action === 'create_event')
    .map((step) => (typeof step.params?.title === 'string' ? step.params.title.trim() : ''))
  return titles.length > 0 && titles.every((title) => title.length > 0 && content.includes(title))
}
