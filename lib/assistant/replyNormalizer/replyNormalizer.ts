/**
 * AST-012: turns the raw text a model sent back into something the assistant
 * route can trust, with no model call of its own.
 *
 * The model is asked for `{ "assistant_message": "...", "intent": {...} }`, but
 * what arrives can be wrapped in a code fence, prefixed with chatter, cut off
 * halfway, or shaped slightly wrong. Each repair is one small step
 * (`ReplyNormalizationStep`); `ModelReplyNormalizer` runs them in order. A new
 * kind of breakage is a new step, not an edit to the others.
 *
 * The last step checks the intent like a form (`EnforceIntentFormStep`): each
 * field is put into the format the schema asks for, and every field that is
 * still wrong is named. Which schemas apply is injected (`IntentChecker`), so
 * this file imports nothing from the app and the same code runs in the route,
 * in tests, and in `scripts/normalizeAssistantReply.ts`.
 */

import { readModelConflictOverride, type ModelConflictOverrideClaim } from '@/lib/scheduling/conflictOverride'

/** What was done to make a reply usable. Safe to log: never contains reply text. */
export type ReplyRepair =
  | 'unwrapped_code_fence'
  | 'separated_prose'
  | 'removed_trailing_commas'
  | 'straightened_quotes'
  | 'dropped_truncated_intent'
  | 'parsed_string_intent'
  | 'renamed_message_key'
  | 'dropped_non_text_message'
  | 'fixed_intent_fields'

/** One field put into the format the schema asks for. Names only, never values. */
export type IntentFieldRepair = { field: string; repair: string }

export type IntentFieldProblemKind =
  | 'missing'
  | 'wrong_type'
  | 'wrong_format'
  | 'not_an_option'
  | 'out_of_range'
  | 'rule'
  | 'invalid'

/**
 * One field the schema still rejects. `detail` is only set for `rule`, and is
 * the schema author's own sentence; it never contains text from the reply.
 */
export type IntentFieldProblem = { field: string; problem: IntentFieldProblemKind; detail?: string }

/**
 * The result of checking the intent against its schema.
 * `none`: there is no intent. `unchecked`: the action has no fields to check.
 * `valid`: correct as sent. `repaired`: correct after `fieldRepairs`.
 * `invalid`: `problems` names what is wrong; the intent must not be acted on as is.
 */
export type IntentCheck = {
  status: 'none' | 'unchecked' | 'valid' | 'repaired' | 'invalid'
  /** The action the intent was checked as, or null when it names none we have. */
  action: string | null
  fieldRepairs: IntentFieldRepair[]
  problems: IntentFieldProblem[]
}

/** Checks one intent against the schema for its action. Implemented outside this file. */
export interface IntentChecker {
  check(intent: unknown): { intent: unknown; check: IntentCheck }
}

export const NO_INTENT_CHECK: IntentCheck = { status: 'none', action: null, fieldRepairs: [], problems: [] }

export type NormalizedModelReply = {
  /**
   * `clean`: usable as sent. `repaired`: usable after the listed repairs.
   * `unreadable`: no envelope could be recovered; `intent` is null and
   * `assistantMessage` holds only plain prose (never raw or partial JSON).
   */
  status: 'clean' | 'repaired' | 'unreadable'
  assistantMessage: string
  /** The intent to validate, or null when there is none that may be acted on. */
  intent: unknown | null
  repairs: ReplyRepair[]
  /** How the intent fared against its schema. Safe to log. */
  intentCheck: IntentCheck
  /** AST-020: the model says the owner approved overlapping events. Present only when claimed. */
  negotiationStatus?: unknown
  timing?: unknown
  conflictOverride?: ModelConflictOverrideClaim
}

/** The reply as it moves through the steps. Steps return a new draft. */
export type ReplyDraft = {
  /** The reply text, after any unwrapping. */
  readonly text: string
  /** From the first `{` to its matching `}`, or to the end when it never closes. */
  readonly candidate: string | null
  readonly candidateClosed: boolean
  /** Plain text before the object. */
  readonly prose: string
  /** Plain text after the object. */
  readonly trailing: string
  readonly envelope: Record<string, unknown> | null
  /** True when the reply is a JSON list of objects, which is never an envelope. */
  readonly listReply: boolean
  /** True when the envelope was rebuilt from a reply that was cut off. */
  readonly truncated: boolean
  readonly assistantMessage: string
  readonly intent: unknown | null
  readonly repairs: readonly ReplyRepair[]
  readonly intentCheck: IntentCheck
  readonly conflictOverride?: ModelConflictOverrideClaim
}

export interface ReplyNormalizationStep {
  readonly name: string
  apply(draft: ReplyDraft): ReplyDraft
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

function withRepair(draft: ReplyDraft, repair: ReplyRepair): readonly ReplyRepair[] {
  return draft.repairs.includes(repair) ? draft.repairs : [...draft.repairs, repair]
}

/** ```json ... ``` (closed, or left open by a reply that was cut off). */
export class UnwrapCodeFenceStep implements ReplyNormalizationStep {
  readonly name = 'unwrap-code-fence'

  apply(draft: ReplyDraft): ReplyDraft {
    const closed = draft.text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
    if (closed) {
      return { ...draft, text: closed[1].trim(), repairs: withRepair(draft, 'unwrapped_code_fence') }
    }
    const open = draft.text.match(/^\s*```(?:json)?\s*([\s\S]*)$/i)
    if (open) {
      return { ...draft, text: open[1].trim(), repairs: withRepair(draft, 'unwrapped_code_fence') }
    }
    return draft
  }
}

/**
 * Finds the first JSON object in the text, respecting braces inside strings.
 * An object that is an element of a list is not an envelope: the reply asked
 * for several things at once, and acting on the first would drop the rest.
 */
export class LocateObjectStep implements ReplyNormalizationStep {
  readonly name = 'locate-object'

  apply(draft: ReplyDraft): ReplyDraft {
    const text = draft.text
    const start = text.indexOf('{')
    if (start === -1) return draft
    const before = text.slice(0, start)
    if (/\[\s*$/.test(before)) {
      return { ...draft, listReply: true, prose: before.replace(/\[\s*$/, '').trim() }
    }
    // A reply written entirely with curly quotes uses them as its string marks.
    const curlyStrings = !text.includes('"')
    let depth = 0
    let inString = false
    let escaped = false
    for (let index = start; index < text.length; index += 1) {
      const char = text[index]
      if (escaped) { escaped = false; continue }
      if (char === '\\') { escaped = inString; continue }
      if (char === '"') { inString = !inString; continue }
      if (curlyStrings && char === '\u201C') { inString = true; continue }
      if (curlyStrings && char === '\u201D') { inString = false; continue }
      if (inString) continue
      if (char === '{') depth += 1
      else if (char === '}') {
        depth -= 1
        if (depth === 0) {
          return {
            ...draft,
            candidate: text.slice(start, index + 1),
            candidateClosed: true,
            prose: before.trim(),
            trailing: text.slice(index + 1).trim(),
          }
        }
      }
    }
    return { ...draft, candidate: text.slice(start), candidateClosed: false, prose: before.trim() }
  }
}

function foundEnvelope(draft: ReplyDraft, envelope: Record<string, unknown>, repairs: readonly ReplyRepair[]): ReplyDraft {
  const separated = draft.prose.length > 0 || draft.trailing.length > 0
  return {
    ...draft,
    envelope,
    repairs: separated && !repairs.includes('separated_prose') ? [...repairs, 'separated_prose'] : repairs,
  }
}

/** The object parses as written. */
export class ParseStrictStep implements ReplyNormalizationStep {
  readonly name = 'parse-strict'

  apply(draft: ReplyDraft): ReplyDraft {
    if (draft.envelope || !draft.candidate || !draft.candidateClosed) return draft
    const envelope = parseObject(draft.candidate)
    return envelope ? foundEnvelope(draft, envelope, draft.repairs) : draft
  }
}

function removeTrailingCommas(json: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') { inString = true; out += char; continue }
    if (char === ',' && /^\s*[}\]]/.test(json.slice(index + 1))) continue
    out += char
  }
  return out
}

/**
 * Curly quotes used as string marks become straight ones. Inside a string that
 * is already marked with straight quotes they are the owner's text and stay.
 */
function straightenQuotes(json: string): string {
  let out = ''
  let inStraightString = false
  let escaped = false
  for (const char of json) {
    if (inStraightString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inStraightString = false
      continue
    }
    if (char === '"') inStraightString = true
    out += char === '\u201C' || char === '\u201D' ? '"' : char
  }
  return out
}

/** Small, well-known slips: a trailing comma, curly quotes used as JSON quotes. */
export class LoosenJsonStep implements ReplyNormalizationStep {
  readonly name = 'loosen-json'

  private readonly attempts: ReadonlyArray<{ repairs: ReplyRepair[]; fix: (json: string) => string }> = [
    { repairs: ['removed_trailing_commas'], fix: removeTrailingCommas },
    { repairs: ['straightened_quotes'], fix: straightenQuotes },
    { repairs: ['straightened_quotes', 'removed_trailing_commas'], fix: (json) => removeTrailingCommas(straightenQuotes(json)) },
  ]

  apply(draft: ReplyDraft): ReplyDraft {
    if (draft.envelope || !draft.candidate || !draft.candidateClosed) return draft
    for (const attempt of this.attempts) {
      const fixed = attempt.fix(draft.candidate)
      if (fixed === draft.candidate) continue
      const envelope = parseObject(fixed)
      if (envelope) return foundEnvelope(draft, envelope, [...draft.repairs, ...attempt.repairs])
    }
    return draft
  }
}

/**
 * A reply that stops before its object closes. If the message was complete it
 * is kept; the half-written intent is dropped, so a cut-off reply can ask a
 * question but can never create, move, or delete anything.
 */
export class RecoverTruncatedMessageStep implements ReplyNormalizationStep {
  readonly name = 'recover-truncated-message'

  apply(draft: ReplyDraft): ReplyDraft {
    if (draft.envelope || !draft.candidate || draft.candidateClosed) return draft
    const complete = draft.candidate.match(/"assistant_message"\s*:\s*("(?:[^"\\]|\\.)*")/)
    if (!complete) return draft
    let message: unknown
    try {
      message = JSON.parse(complete[1])
    } catch {
      return draft
    }
    if (typeof message !== 'string' || !message.trim()) return draft
    return {
      ...draft,
      envelope: { assistant_message: message },
      truncated: true,
      repairs: withRepair(draft, 'dropped_truncated_intent'),
    }
  }
}

const OTHER_MESSAGE_KEYS = ['message', 'reply', 'response'] as const

/** Reads the message and the intent out of the envelope, whatever shape it took. */
export class ShapeEnvelopeStep implements ReplyNormalizationStep {
  readonly name = 'shape-envelope'

  apply(draft: ReplyDraft): ReplyDraft {
    const envelope = draft.envelope
    if (!envelope) return draft
    let repairs = draft.repairs

    let assistantMessage = draft.prose
    const written = envelope.assistant_message
    if (typeof written === 'string') {
      assistantMessage = written
    } else if (written !== undefined && written !== null) {
      assistantMessage = ''
      repairs = [...repairs, 'dropped_non_text_message']
    } else {
      const otherKey = OTHER_MESSAGE_KEYS.find((key) => typeof envelope[key] === 'string' && 'intent' in envelope)
      if (otherKey) {
        assistantMessage = envelope[otherKey] as string
        repairs = [...repairs, 'renamed_message_key']
      }
    }

    if (draft.truncated) return { ...draft, assistantMessage, intent: null, repairs }

    // AST-020: an approval of overlaps sits beside the intent, not inside it.
    const conflictOverride = readModelConflictOverride(envelope)

    // A flat intent with no envelope is the older reply format; it is still read.
    let intent: unknown = envelope.intent ?? envelope
    if (typeof intent === 'string') {
      const parsed = parseObject(intent)
      if (parsed) {
        intent = parsed
        repairs = [...repairs, 'parsed_string_intent']
      }
    }
    return { ...draft, assistantMessage, intent, repairs, ...(conflictOverride ? { conflictOverride } : {}) }
  }
}

/**
 * Form validation for the intent: formats are corrected where that is
 * unambiguous, and what is still wrong is named field by field.
 */
export class EnforceIntentFormStep implements ReplyNormalizationStep {
  readonly name = 'enforce-intent-form'

  constructor(private readonly checker: IntentChecker) {}

  apply(draft: ReplyDraft): ReplyDraft {
    if (draft.intent === null) return draft
    const { intent, check } = this.checker.check(draft.intent)
    return {
      ...draft,
      intent,
      intentCheck: check,
      repairs: check.fieldRepairs.length > 0 ? withRepair(draft, 'fixed_intent_fields') : draft.repairs,
    }
  }
}

function isJsonValue(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

export class ModelReplyNormalizer {
  constructor(private readonly steps: readonly ReplyNormalizationStep[]) {}

  normalize(content: string): NormalizedModelReply {
    let draft: ReplyDraft = {
      text: content.trim(),
      candidate: null,
      candidateClosed: false,
      prose: '',
      trailing: '',
      envelope: null,
      listReply: false,
      truncated: false,
      assistantMessage: '',
      intent: null,
      repairs: [],
      intentCheck: NO_INTENT_CHECK,
    }
    for (const step of this.steps) draft = step.apply(draft)

    if (!draft.envelope) {
      // Only prose may be shown: nothing from the first brace on, and never a bare JSON value.
      const prose = draft.candidate !== null || draft.listReply ? draft.prose : isJsonValue(draft.text) ? '' : draft.text
      return { status: 'unreadable', assistantMessage: prose, intent: null, repairs: [], intentCheck: NO_INTENT_CHECK }
    }
    return {
      status: draft.repairs.length > 0 ? 'repaired' : 'clean',
      assistantMessage: draft.assistantMessage,
      intent: draft.intent,
      repairs: [...draft.repairs],
      intentCheck: draft.intentCheck,
      ...(draft.envelope?.negotiation_status ? { negotiationStatus: draft.envelope.negotiation_status } : {}),
      ...(draft.envelope?.timing ? { timing: draft.envelope.timing } : {}),
      ...(draft.conflictOverride ? { conflictOverride: draft.conflictOverride } : {}),
    }
  }
}

/** The steps that read a reply into a message and an intent, in order. */
export function replyReadingSteps(): ReplyNormalizationStep[] {
  return [
    new UnwrapCodeFenceStep(),
    new LocateObjectStep(),
    new ParseStrictStep(),
    new LoosenJsonStep(),
    new RecoverTruncatedMessageStep(),
    new ShapeEnvelopeStep(),
  ]
}
