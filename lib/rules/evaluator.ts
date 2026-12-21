import type { SupabaseClient } from '@supabase/supabase-js'
import type { ParsedCondition } from './parser'

export type RuleViolation = {
  ruleId: string
  ruleText: string
  reason: string
}

export type ParamModification = {
  ruleId: string
  field: string
  value: unknown
  reason: string
}

export type EvaluationResult = {
  allowed: boolean
  violations: RuleViolation[]
  modifications: ParamModification[]
}

type RuleRow = {
  id: string
  rule_text: string
  parsed_condition: ParsedCondition
  action_filter: string[] | null
  priority: number
}

/**
 * Evaluate all enabled user rules against a proposed action + params.
 * - Hard violations → block the step
 * - Soft modifications (conferencing defaults) → modify params silently
 */
export async function evaluateRules(
  supabase: SupabaseClient,
  userId: string,
  action: string,
  params: Record<string, unknown>,
): Promise<EvaluationResult> {
  const { data: rules, error } = await supabase
    .from('user_rules')
    .select('id, rule_text, parsed_condition, action_filter, priority')
    .eq('user_id', userId)
    .eq('enabled', true)
    .order('priority', { ascending: false })

  if (error || !rules) {
    // If rules can't be loaded, allow the action (fail-open)
    return { allowed: true, violations: [], modifications: [] }
  }

  const violations: RuleViolation[] = []
  const modifications: ParamModification[] = []

  for (const rule of rules as RuleRow[]) {
    // Check action filter — skip if rule doesn't apply to this action
    if (rule.action_filter && rule.action_filter.length > 0 && !rule.action_filter.includes(action)) {
      continue
    }

    const cond = rule.parsed_condition
    evaluateCondition(rule, cond, action, params, violations, modifications)
  }

  return {
    allowed: violations.length === 0,
    violations,
    modifications,
  }
}

function evaluateCondition(
  rule: RuleRow,
  cond: ParsedCondition,
  _action: string,
  params: Record<string, unknown>,
  violations: RuleViolation[],
  modifications: ParamModification[],
): void {
  switch (cond.type) {
    case 'time_constraint': {
      const startTime = params.start_time as string | undefined
      if (!startTime) break

      // startTime is "HH:MM" format from LLM
      const hour = parseInt(startTime.split(':')[0], 10)
      const min = parseInt(startTime.split(':')[1] ?? '0', 10)
      const totalMinutes = hour * 60 + min

      if (cond.not_before) {
        const [bh, bm] = cond.not_before.split(':').map(Number)
        if (totalMinutes < bh * 60 + bm) {
          violations.push({
            ruleId: rule.id,
            ruleText: rule.rule_text,
            reason: `Start time ${startTime} is before ${cond.not_before}`,
          })
        }
      }

      if (cond.not_after) {
        const [ah, am] = cond.not_after.split(':').map(Number)
        if (totalMinutes >= ah * 60 + am) {
          violations.push({
            ruleId: rule.id,
            ruleText: rule.rule_text,
            reason: `Start time ${startTime} is after ${cond.not_after}`,
          })
        }
      }
      break
    }

    case 'day_constraint': {
      const date = params.date as string | undefined
      if (!date || !cond.blocked_days) break

      const dayOfWeek = new Date(date + 'T12:00:00').getDay() // noon to avoid TZ issues
      if (cond.blocked_days.includes(dayOfWeek)) {
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
        violations.push({
          ruleId: rule.id,
          ruleText: rule.rule_text,
          reason: `Cannot schedule on ${dayNames[dayOfWeek]}`,
        })
      }
      break
    }

    case 'duration_limit': {
      const startTime = params.start_time as string | undefined
      const endTime = params.end_time as string | undefined
      if (!startTime || !endTime || !cond.max_duration_minutes) break

      const [sh, sm] = startTime.split(':').map(Number)
      const [eh, em] = endTime.split(':').map(Number)
      const durationMinutes = (eh * 60 + em) - (sh * 60 + sm)

      if (durationMinutes > cond.max_duration_minutes) {
        violations.push({
          ruleId: rule.id,
          ruleText: rule.rule_text,
          reason: `Duration ${durationMinutes}min exceeds maximum ${cond.max_duration_minutes}min`,
        })
      }
      break
    }

    case 'conferencing_default': {
      // Soft modification — add conferencing if not already specified
      if (!params.meeting_link && cond.conferencing_type) {
        const title = (params.title as string ?? '').toLowerCase()
        // If there's a keyword filter, only apply if title contains it
        if (!cond.conferencing_keyword || title.includes(cond.conferencing_keyword)) {
          modifications.push({
            ruleId: rule.id,
            field: 'meeting_link',
            value: cond.conferencing_type === 'teams' ? 'teams' : 'google_meet',
            reason: `Auto-adding ${cond.conferencing_type} per rule: "${rule.rule_text}"`,
          })
        }
      }
      break
    }

    case 'buffer_time':
      // Not a per-step modification: a buffer shapes *where* the assistant is
      // willing to place things, which happens before a step exists. It is
      // applied by lib/scheduling/schedulingPreferences.ts, which reads these
      // same rules and feeds the resulting buffer into the free-window search
      // and the study planner.
      //
      // (This branch previously claimed the orchestrator handled it. It did
      // not — the orchestrator has never contained any buffer logic, so every
      // buffer_time rule a user wrote silently did nothing.)
      break

    case 'custom':
      // Custom rules can't be auto-evaluated — skip
      break
  }
}
