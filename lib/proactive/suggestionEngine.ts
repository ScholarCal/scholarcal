/**
 * Suggestion engine — runs schedule analyzer and manages suggestions in DB.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { analyzeDay, type CalendarEvent, type ScheduleIssue } from './scheduleAnalyzer'

/**
 * Generate daily suggestions by analyzing today's schedule.
 * - Runs the schedule analyzer
 * - Expires old pending suggestions
 * - Inserts new suggestions (deduped by type + affected events)
 */
export async function generateDailySuggestions(
  supabase: SupabaseClient,
  userId: string,
  today: string // YYYY-MM-DD
): Promise<{ inserted: number; expired: number }> {
  // 1. Fetch today's events
  const dayStart = `${today}T00:00:00`
  const dayEnd = `${today}T23:59:59`

  const { data: events } = await supabase
    .from('user_events')
    .select('id, title, start_time, end_time, location')
    .eq('user_id', userId)
    .gte('start_time', dayStart)
    .lte('start_time', dayEnd)
    .order('start_time')

  const calEvents: CalendarEvent[] = (events ?? []).map(e => ({
    id: e.id,
    title: e.title ?? 'Untitled',
    start_time: e.start_time,
    end_time: e.end_time,
    location: e.location,
  }))

  // 2. Analyze
  const issues = analyzeDay(calEvents)

  // 3. Expire old pending suggestions for this user
  const { data: expiredRows } = await supabase
    .from('agent_suggestions')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('status', 'pending')
    .lt('created_at', `${today}T00:00:00`)
    .select('id')

  const expired = expiredRows?.length ?? 0

  // 4. Insert new suggestions (skip if same type+events combo exists today)
  let inserted = 0
  for (const issue of issues) {
    const key = `${issue.type}:${issue.affectedEventIds.sort().join(',')}`

    // Check for existing suggestion with same context key today
    const { data: existing } = await supabase
      .from('agent_suggestions')
      .select('id')
      .eq('user_id', userId)
      .eq('type', issue.type)
      .eq('status', 'pending')
      .gte('created_at', `${today}T00:00:00`)
      .limit(1)

    if (existing && existing.length > 0) continue

    const { error } = await supabase
      .from('agent_suggestions')
      .insert({
        user_id: userId,
        type: issue.type,
        title: issue.title,
        description: issue.description,
        severity: issue.severity,
        suggested_action: issue.suggestedAction ?? null,
        context: { affectedEventIds: issue.affectedEventIds, key },
        status: 'pending',
        expires_at: `${today}T23:59:59`,
      })

    if (!error) inserted++
  }

  return { inserted, expired }
}
