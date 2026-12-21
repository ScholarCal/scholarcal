import type { SupabaseClient } from '@supabase/supabase-js'
import type { ParsedCondition } from '@/lib/rules/parser'

/**
 * The scheduling preferences that shape *where* the assistant places things.
 *
 * One resolver so the LLM prompt, the free-window search, and the deterministic
 * study planner all agree. Previously nothing agreed, because nothing existed:
 * `user_settings` carried no scheduling preferences, and a `buffer_time` rule
 * ("15 min buffer between meetings") parsed, saved, and was then discarded by
 * lib/rules/evaluator.ts.
 */

export type SchedulingPreferences = {
  /** Breathing room around existing events, in minutes. */
  bufferMinutes: number
  /** Local hours bounding the schedulable day (end exclusive). */
  dayStartHour: number
  dayEndHour: number
  /** Cap on hours the assistant will fill in a single day. */
  maxDailyScheduledHours: number
}

export const DEFAULT_SCHEDULING_PREFERENCES: SchedulingPreferences = {
  bufferMinutes: 15,
  dayStartHour: 9,
  dayEndHour: 21,
  maxDailyScheduledHours: 8,
}

type SettingsRow = {
  buffer_minutes?: number | null
  day_start_hour?: number | null
  day_end_hour?: number | null
  max_daily_scheduled_hours?: number | null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Merge a settings row over the defaults.
 *
 * Pure, and tolerant of a row that predates the migration: a column that is
 * missing or null falls back rather than producing NaN, because a NaN buffer
 * would silently widen every busy span to nothing and hand the model the whole
 * day as free.
 */
export function resolveSchedulingPreferences(
  settings: SettingsRow | null | undefined,
  ruleBufferMinutes?: number | null,
): SchedulingPreferences {
  const base = DEFAULT_SCHEDULING_PREFERENCES

  const num = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback

  let dayStartHour = clamp(num(settings?.day_start_hour, base.dayStartHour), 0, 23)
  let dayEndHour = clamp(num(settings?.day_end_hour, base.dayEndHour), 1, 24)
  // An inverted or zero-length day would make the free-window search return
  // nothing, and the assistant would quietly stop proposing times at all.
  if (dayEndHour <= dayStartHour) {
    dayStartHour = base.dayStartHour
    dayEndHour = base.dayEndHour
  }

  // An explicit rule ("15 min buffer between meetings") is a deliberate
  // instruction and outranks the settings slider.
  const bufferSource = ruleBufferMinutes ?? settings?.buffer_minutes
  const bufferMinutes = clamp(num(bufferSource, base.bufferMinutes), 0, 120)

  return {
    bufferMinutes,
    dayStartHour,
    dayEndHour,
    maxDailyScheduledHours: clamp(
      num(settings?.max_daily_scheduled_hours, base.maxDailyScheduledHours),
      1,
      24,
    ),
  }
}

/** Highest buffer named by an enabled `buffer_time` rule, or null if none. */
export function bufferMinutesFromRules(
  rules: Array<{ parsed_condition: ParsedCondition | null }> | null | undefined,
): number | null {
  if (!rules?.length) return null
  let best: number | null = null
  for (const rule of rules) {
    const condition = rule.parsed_condition
    if (!condition || condition.type !== 'buffer_time') continue
    const minutes = condition.buffer_minutes
    if (typeof minutes !== 'number' || !Number.isFinite(minutes)) continue
    // Most protective wins when a user has written more than one.
    if (best === null || minutes > best) best = minutes
  }
  return best
}

/**
 * Load the effective preferences for a user. Never throws: scheduling must
 * still work when settings or rules are unavailable, just with defaults.
 */
export async function loadSchedulingPreferences(
  supabase: SupabaseClient,
  userId: string,
): Promise<SchedulingPreferences> {
  try {
    const [settingsResult, rulesResult] = await Promise.all([
      supabase
        .from('user_settings')
        .select('buffer_minutes, day_start_hour, day_end_hour, max_daily_scheduled_hours')
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('user_rules')
        .select('parsed_condition')
        .eq('user_id', userId)
        .eq('enabled', true),
    ])

    return resolveSchedulingPreferences(
      settingsResult.data as SettingsRow | null,
      bufferMinutesFromRules(rulesResult.data as Array<{ parsed_condition: ParsedCondition | null }> | null),
    )
  } catch {
    return DEFAULT_SCHEDULING_PREFERENCES
  }
}
