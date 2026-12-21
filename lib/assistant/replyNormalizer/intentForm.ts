/**
 * AST-012: checks a model's intent the way a form is validated, with no model
 * call. The schema for the intent's action decides what is correct.
 *
 * 1. A field written in the wrong format is rewritten when there is exactly one
 *    thing it can mean ("3:00 PM" is "15:00"). Each kind of rewrite is one
 *    `IntentFieldRule`. A rewrite is kept only if the schema then accepts that
 *    field, so a rule can never make a request less correct.
 * 2. Whatever the schema still rejects is named, field by field. Nothing is
 *    guessed: "11/12/2026" could be two different days, so it is reported.
 *
 * Schemas and rules are injected. A new action is a new entry in the forms; a
 * new kind of rewrite is a new rule.
 */
import type { ZodIssue, ZodTypeAny } from 'zod'
import type {
  IntentCheck,
  IntentChecker,
  IntentFieldProblem,
  IntentFieldProblemKind,
  IntentFieldRepair,
} from './replyNormalizer'
import { NO_INTENT_CHECK } from './replyNormalizer'

/** What a rule wants done with a field: a new value, or the field removed. */
export type IntentFieldFix = { value: unknown } | { remove: true }

export interface IntentFieldRule {
  /** Logged as the repair's name. */
  readonly name: string
  /** The fix for this value, or null when the rule has nothing to offer. */
  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null
}

type Path = ReadonlyArray<string | number>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

function valueAt(root: unknown, path: Path): unknown {
  let current = root
  for (const key of path) {
    if (Array.isArray(current) && typeof key === 'number') current = current[key]
    else if (isRecord(current) && typeof key === 'string') current = current[key]
    else return undefined
  }
  return current
}

/** A copy of `root` with the fix applied at `path`, or null when it cannot be applied there. */
function withFix(root: unknown, path: Path, fix: IntentFieldFix): unknown | null {
  if (path.length === 0) return null
  const copy = structuredClone(root)
  const parent = valueAt(copy, path.slice(0, -1))
  const key = path[path.length - 1]
  if (isRecord(parent) && typeof key === 'string') {
    if ('remove' in fix) delete parent[key]
    else parent[key] = fix.value
    return copy
  }
  if (Array.isArray(parent) && typeof key === 'number' && !('remove' in fix)) {
    parent[key] = fix.value
    return copy
  }
  return null
}

function samePath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index])
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

const CLOCK_TIME = /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(a\.?m\.?|p\.?m\.?)?$/i

/**
 * "3:00 PM", "9:05" or "16:00:00", written as 24-hour HH:MM. A date and time in
 * one value ("2026-11-25T23:00:00") is left alone: the day it carries may be a
 * different day from the event's, and cutting it off would change the event.
 */
export class ClockTimeFormatRule implements IntentFieldRule {
  readonly name = 'clock_time_format'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_string' || typeof value !== 'string') return null
    const text = value.trim()
    const clock = text.match(CLOCK_TIME)
    if (!clock) return null
    const [, hourText, minuteText, meridiem] = clock
    // A bare "9" is not a time of day anyone can be sure of.
    if (minuteText === undefined && !meridiem) return null
    let hour = Number(hourText)
    const minute = Number(minuteText ?? '0')
    if (minute > 59) return null
    if (meridiem) {
      if (hour < 1 || hour > 12) return null
      const afternoon = meridiem.toLowerCase().startsWith('p')
      hour = (hour % 12) + (afternoon ? 12 : 0)
    } else if (hour > 23) {
      return null
    }
    return { value: `${twoDigits(hour)}:${twoDigits(minute)}` }
  }
}

const YEAR_FIRST_DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/

/** "2026-1-5" or "2026/01/05", written as YYYY-MM-DD. Year first only, and never a date with a time. */
export class CalendarDateFormatRule implements IntentFieldRule {
  readonly name = 'calendar_date_format'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_string' || typeof value !== 'string') return null
    const text = value.trim()
    const parts = text.match(YEAR_FIRST_DATE)
    if (!parts) return null
    const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null
    return { value: `${parts[1]}-${twoDigits(month)}-${twoDigits(day)}` }
  }
}

/** "90" where a number belongs. */
export class NumberTextRule implements IntentFieldRule {
  readonly name = 'number_from_text'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_type' || typeof value !== 'string') return null
    if (issue.expected !== 'number' && issue.expected !== 'integer') return null
    return /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? { value: Number(value.trim()) } : null
  }
}

/** "true" or "false" where a yes/no belongs. */
export class BooleanTextRule implements IntentFieldRule {
  readonly name = 'boolean_from_text'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_type' || issue.expected !== 'boolean' || typeof value !== 'string') return null
    const text = value.trim().toLowerCase()
    return text === 'true' ? { value: true } : text === 'false' ? { value: false } : null
  }
}

/** "Zoom" where the options are written "zoom". */
export class MatchOptionRule implements IntentFieldRule {
  readonly name = 'matched_option'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_enum_value' && issue.code !== 'invalid_union_discriminator') return null
    if (typeof value !== 'string') return null
    const wanted = value.trim().toLowerCase()
    const option = issue.options.find((candidate) => typeof candidate === 'string' && candidate.toLowerCase() === wanted)
    return option === undefined ? null : { value: option }
  }
}

/** One name where a list belongs. Text that might hold several is left alone. */
export class SingleItemListRule implements IntentFieldRule {
  readonly name = 'single_item_list'

  fix(value: unknown, issue: ZodIssue): IntentFieldFix | null {
    if (issue.code !== 'invalid_type' || issue.expected !== 'array' || typeof value !== 'string') return null
    const text = value.trim()
    if (!text || /[,;\n]|\band\b/i.test(text)) return null
    return { value: [text] }
  }
}

/** null or "" means "not filled in". Kept only where the schema lets the field be left out. */
export class ClearEmptyValueRule implements IntentFieldRule {
  readonly name = 'cleared_empty_value'

  fix(value: unknown): IntentFieldFix | null {
    return value === null || (typeof value === 'string' && value.trim() === '') ? { remove: true } : null
  }
}

export function defaultIntentFieldRules(): IntentFieldRule[] {
  return [
    new ClockTimeFormatRule(),
    new CalendarDateFormatRule(),
    new NumberTextRule(),
    new BooleanTextRule(),
    new MatchOptionRule(),
    new SingleItemListRule(),
    new ClearEmptyValueRule(),
  ]
}

const PROBLEM_BY_ISSUE: Readonly<Partial<Record<ZodIssue['code'], IntentFieldProblemKind>>> = {
  invalid_type: 'wrong_type',
  invalid_string: 'wrong_format',
  invalid_enum_value: 'not_an_option',
  invalid_union_discriminator: 'not_an_option',
  invalid_literal: 'not_an_option',
  too_small: 'out_of_range',
  too_big: 'out_of_range',
}

function problemFor(intent: unknown, issue: ZodIssue): IntentFieldProblem {
  const field = issue.path.join('.')
  // `custom` is a rule written into the schema; its message is the schema author's text.
  if (issue.code === 'custom') return { field, problem: 'rule', detail: issue.message }
  if (isEmpty(valueAt(intent, issue.path))) return { field, problem: 'missing' }
  return { field, problem: PROBLEM_BY_ISSUE[issue.code] ?? 'invalid' }
}

/** Enough for a wrong action, then wrong fields, then a rule that spans fields. */
const MAX_PASSES = 4

export class IntentFormChecker implements IntentChecker {
  /**
   * @param forms the schema for each action that has fields to check
   * @param rules format rewrites, tried in order for each rejected field
   * @param uncheckedActions actions that are valid but carry nothing to check
   */
  constructor(
    private readonly forms: Readonly<Record<string, ZodTypeAny>>,
    private readonly rules: readonly IntentFieldRule[],
    private readonly uncheckedActions: readonly string[] = [],
  ) {}

  check(intent: unknown): { intent: unknown; check: IntentCheck } {
    if (intent === null || intent === undefined) return { intent: null, check: NO_INTENT_CHECK }
    if (!isRecord(intent)) return this.rejected(intent, { field: '', problem: 'wrong_type' })

    const written = intent.action
    if (isEmpty(written)) return this.rejected(intent, { field: 'action', problem: 'missing' })
    if (typeof written !== 'string') return this.rejected(intent, { field: 'action', problem: 'wrong_type' })
    const action = written.trim().toLowerCase()
    const form = Object.hasOwn(this.forms, action) ? this.forms[action] : null
    if (!form && !this.uncheckedActions.includes(action)) {
      return this.rejected(intent, { field: 'action', problem: 'not_an_option' })
    }

    const fieldRepairs: IntentFieldRepair[] = []
    let current: unknown = intent
    if (action !== written) {
      current = { ...intent, action }
      fieldRepairs.push({ field: 'action', repair: 'matched_option' })
    }
    if (!form) return { intent: current, check: { status: 'unchecked', action, fieldRepairs, problems: [] } }

    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      const result = form.safeParse(current)
      if (result.success) break
      let changed = false
      for (const issue of result.error.issues) {
        const repaired = this.repair(form, current, issue)
        if (!repaired) continue
        current = repaired.intent
        fieldRepairs.push({ field: issue.path.join('.'), repair: repaired.rule })
        changed = true
      }
      if (!changed) break
    }

    const final = form.safeParse(current)
    if (final.success) {
      return { intent: current, check: { status: fieldRepairs.length > 0 ? 'repaired' : 'valid', action, fieldRepairs, problems: [] } }
    }
    const problems: IntentFieldProblem[] = []
    for (const issue of final.error.issues) {
      const problem = problemFor(current, issue)
      if (!problems.some((known) => known.field === problem.field && known.problem === problem.problem)) problems.push(problem)
    }
    return { intent: current, check: { status: 'invalid', action, fieldRepairs, problems } }
  }

  private rejected(intent: unknown, problem: IntentFieldProblem): { intent: unknown; check: IntentCheck } {
    return { intent, check: { status: 'invalid', action: null, fieldRepairs: [], problems: [problem] } }
  }

  /** The first rule whose fix makes the schema accept this field. */
  private repair(form: ZodTypeAny, intent: unknown, issue: ZodIssue): { intent: unknown; rule: string } | null {
    const value = valueAt(intent, issue.path)
    for (const rule of this.rules) {
      const fix = rule.fix(value, issue)
      if (!fix) continue
      const candidate = withFix(intent, issue.path, fix)
      if (candidate === null) continue
      const result = form.safeParse(candidate)
      if (result.success || !result.error.issues.some((left) => samePath(left.path, issue.path))) {
        return { intent: candidate, rule: rule.name }
      }
    }
    return null
  }
}
