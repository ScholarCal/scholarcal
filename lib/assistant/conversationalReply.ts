/**
 * What the assistant says when a request is not ready to schedule yet.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-008 and AST-009. The model's own words
 * are used whenever they are safe. When they are not, the reply is built from
 * the request (what is being planned, which times are open) and never from a
 * generic "I need more information" line.
 */

import type { FreeWindow } from '@/lib/scheduling/freeWindows'
import {
  fitsFreeWindow,
  frameForDate,
  keepsStatedClockTime,
  listTimeOptions,
  parseModelTimeOptions,
  resolveRequestedTimeFrame,
  type StatedClockTime,
  type TimeOption,
  type TimeOptionStrategy,
} from './timeOptions'

const COMMIT_WORDS = /\b(?:done|scheduled|added|created|updated|cancelled|canceled)\b|on your calendar/i
const SETTLED_SET = /\b(?:all|is|are|been|now|it'?s|that'?s|you'?re)\s+set\b/i
// "should be scheduled", "want it added": talking about a write, not reporting one.
const PROSPECTIVE = /\b(?:be|get|want\s+(?:it|this|that|them)|like\s+(?:it|this|that|them)|need\s+(?:it|this|that|them))\s+(?:scheduled|added|created|updated|cancelled|canceled)\b/gi

// "I've set your reminder", "I scheduled it for 7 PM": a finished write in the
// first person. A claim even when the sentence goes on to ask something.
const FIRST_PERSON_DONE = /\bI(?:'ve|\s+have)?\s+(?:just\s+|already\s+|now\s+)?(?:scheduled|added|created|updated|cancelled|canceled|booked|moved|saved)\b|\bI(?:'ve|\s+have)\s+(?:just\s+|already\s+|now\s+)?(?:set|put)\b/i
// "I set it for 7" is a claim; "should I set it for 7?" and "how about I set it
// to repeat daily?" are a question and a proposal.
const FIRST_PERSON_SET = /(?<!\b(?:should|shall|can|could|may|might|will|would|do|did|if|when|before|once|until|about|don't|maybe|suppose|say)\s)\bI\s+(?:just\s+|already\s+)?(?:set|put)\b/i
// "Added it for 7, does that work?": a clause that opens with the finished write.
const CLAUSE_OPENS_DONE = /(?:^|[.!?,;:]\s+)(?:done|all\s+set|scheduled|added|created|updated|cancelled|canceled|booked|saved)\b/i

/**
 * True when the text tells the owner a calendar write already happened. Only
 * server code may say that, after a verified receipt. A question or an offer
 * ("What time should I set it for?") is not such a claim.
 */
export function claimsUnverifiedCommit(text: string): boolean {
  if (FIRST_PERSON_DONE.test(text) || FIRST_PERSON_SET.test(text) || CLAUSE_OPENS_DONE.test(text.trim())) return true
  const sentences = text.match(/[^.!?\n]+[.!?]*/g) ?? []
  return sentences.some((sentence) => {
    const trimmed = sentence.trim()
    if (!trimmed || trimmed.endsWith('?')) return false
    const statement = trimmed.replace(PROSPECTIVE, '')
    return COMMIT_WORDS.test(statement) || SETTLED_SET.test(statement)
  })
}

export type MissingDetail = 'title' | 'date' | 'time' | 'duration' | 'other'

/** The assistant's manner of speaking. Swappable without touching the composer. */
export interface AssistantVoice {
  offerTimes(input: { subject: string | null; times: string; missedFrame: string | null; hasLead: boolean; seed: string }): string
  /** `statedTime` is a clock time the owner just gave ("8:30 PM"), when there is one. */
  askFor(input: { subject: string | null; missing: readonly MissingDetail[]; seed: string; statedTime?: string | null }): string
}

function pickVariant(variants: readonly string[], seed: string): string {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return variants[hash % variants.length]
}

/** Bubbly, but cool about it: warm and quick, no gushing. */
export class ScholarCalVoice implements AssistantVoice {
  offerTimes(input: { subject: string | null; times: string; missedFrame: string | null; hasLead: boolean; seed: string }): string {
    const { subject, times, missedFrame, hasLead, seed } = input
    if (missedFrame) {
      const opener = hasLead ? '' : subject ? `Happy to sort out "${subject}"! ` : 'Happy to sort that out! '
      return `${opener}Nothing's open ${missedFrame}, but you're free ${times}. Pick one, or tell me another time.`
    }
    if (hasLead) {
      return pickVariant([
        `You're free ${times}. Pick one, or tell me another time.`,
        `I checked your calendar and you're free ${times}. Which one works?`,
      ], seed)
    }
    return subject
      ? pickVariant([
        `On it! For "${subject}", you're free ${times}. Which one works, or want a different time?`,
        `Easy one! I checked your calendar and "${subject}" fits ${times}. Pick one, or tell me another time.`,
      ], seed)
      : pickVariant([
        `On it! You're free ${times}. Which one works, or want a different time?`,
        `Easy one! I checked your calendar and you're free ${times}. Pick one, or tell me another time.`,
      ], seed)
  }

  askFor(input: { subject: string | null; missing: readonly MissingDetail[]; seed: string; statedTime?: string | null }): string {
    const { subject, missing } = input
    // AST-017: the owner just gave a time. Asking "roughly when?" would throw it away.
    if (input.statedTime && missing.length === 0) {
      return subject
        ? `Got it, ${input.statedTime} for "${subject}". I couldn't add it just now, sorry! Say "schedule ${subject} at ${input.statedTime}" and I'll put it on your calendar.`
        : `Got it, ${input.statedTime}. I lost track of what that was for, sorry! Tell me what to put at ${input.statedTime} and I'll add it.`
    }
    const about = subject ? ` with "${subject}"` : ''
    const asks: string[] = []
    if (missing.includes('title')) asks.push('what should I call it')
    if (missing.includes('date') || missing.includes('time')) asks.push('which day works (I can find the open times)')
    if (missing.includes('duration')) asks.push('how long should it run')
    if (asks.length === 0) {
      return subject
        ? `Happy to help with "${subject}"! Tell me roughly when you're thinking and I'll find you a spot.`
        : `Happy to help! Tell me what you're planning and roughly when, and I'll find you a spot.`
    }
    const question = asks.length === 1 ? asks[0] : `${asks.slice(0, -1).join(', ')} and ${asks[asks.length - 1]}`
    return `Almost there${about}! Just one thing: ${question}?`
  }
}

/** 1230 minutes after midnight reads "8:30 PM". */
function clockLabel(minutes: number): string {
  const hour = Math.floor(minutes / 60)
  const minute = minutes % 60
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
}

const MISSING_FIELD_DETAILS: Readonly<Record<string, MissingDetail>> = {
  title: 'title',
  date: 'date',
  end_date: 'date',
  time: 'time',
  start_time: 'time',
  end_time: 'time',
  duration: 'duration',
  duration_minutes: 'duration',
}

export function missingDetailsFrom(fields: unknown): MissingDetail[] {
  if (!Array.isArray(fields)) return []
  const details = fields.map((field) => (typeof field === 'string' ? MISSING_FIELD_DETAILS[field] ?? 'other' : 'other'))
  return [...new Set(details)]
}

export type ClarificationInput = {
  /** What the model wrote for the owner, if anything. */
  modelMessage: string
  /** `time_options` from the model's intent, unvalidated. */
  modelTimeOptions?: unknown
  missing: readonly MissingDetail[]
  /** The owner's words for this request, used to read "tonight" and the like. */
  requestText: string
  subject?: string | null
  /** The event's date when it is already known (YYYY-MM-DD, owner's timezone). */
  targetDate?: string | null
  windows: readonly FreeWindow[]
  /**
   * Clock times the owner already gave. When there are any, the composer keeps
   * only options at those times and never invents other times.
   */
  statedClockTimes?: readonly StatedClockTime[]
  timezone: string
  now: Date
}

export type ClarificationReply = {
  assistant_message: string
  time_options: TimeOption[]
}

export class ClarificationReplyComposer {
  constructor(
    private readonly strategy: TimeOptionStrategy,
    private readonly voice: AssistantVoice,
  ) {}

  compose(input: ClarificationInput): ClarificationReply {
    const written = input.modelMessage.trim()
    const usableLead = written.length > 0 && !claimsUnverifiedCommit(written) ? written : null
    const subject = input.subject?.trim() || null
    const seed = `${input.requestText}|${subject ?? ''}`
    // Times are offered only when a time (or day) is the whole question. A
    // question about what, who, or how long is not answered by a list of slots.
    const needsTime = input.missing.length > 0
      && input.missing.every((detail) => detail === 'time' || detail === 'date')

    if (!needsTime) {
      const fixedStart = (input.statedClockTimes ?? []).find((time) => time.role === 'start' && time.meridiemKnown)
      return {
        assistant_message: usableLead ?? this.voice.askFor({
          subject, missing: input.missing, seed, statedTime: fixedStart ? clockLabel(fixedStart.minutes) : null,
        }),
        time_options: [],
      }
    }

    const proposed = parseModelTimeOptions(input.modelTimeOptions, { timezone: input.timezone, now: input.now })
    // A time the model offers must sit inside the owner's free time. One that
    // overlaps a commitment never becomes a button.
    const open = proposed.filter((option) => fitsFreeWindow(option, input.windows))
    // A clock time the owner gave is theirs: a day choice at another time would
    // quietly replace it, so only options at that time survive.
    const stated = input.statedClockTimes ?? []
    const offered = open.filter((option) => keepsStatedClockTime(option, stated, input.timezone))
    const rejectedSome = offered.length < proposed.length
    // The model picked open times and described them itself: its words stand.
    if (offered.length > 0 && !rejectedSome && usableLead) {
      return { assistant_message: usableLead, time_options: offered }
    }
    // Its words name a time that is not open, so they cannot be shown as written.
    const changedStatedTime = offered.length < open.length
    const lead = changedStatedTime || (rejectedSome && input.windows.length > 0) ? null : usableLead

    const spoken = resolveRequestedTimeFrame(input.requestText)
    const dated = input.targetDate ? frameForDate(input.targetDate, input.now, input.timezone, spoken) : null
    const frame = dated ?? spoken
    // Without a known day the open times could be for the wrong date, so the
    // assistant asks which day instead of guessing one.
    const dayKnown = frame !== null && frame.dayOffset !== null
    const picked = offered.length > 0
      ? { options: offered, frameSatisfied: true }
      : dayKnown && stated.length === 0
        ? this.strategy.pick({
          windows: input.windows, timezone: input.timezone, now: input.now, frame, strictFrame: dated !== null,
        })
        : { options: [], frameSatisfied: true }
    if (picked.options.length === 0) {
      return {
        assistant_message: lead ?? this.voice.askFor({ subject, missing: input.missing, seed }),
        time_options: [],
      }
    }

    const offer = this.voice.offerTimes({
      subject,
      times: listTimeOptions(picked.options),
      missedFrame: picked.frameSatisfied ? null : frame?.phrase ?? null,
      hasLead: lead !== null,
      seed,
    })
    return {
      assistant_message: lead ? `${lead} ${offer}` : offer,
      time_options: picked.options,
    }
  }
}
