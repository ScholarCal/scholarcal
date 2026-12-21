import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generateBriefing } from '@/lib/proactive/briefingGenerator'
import { analyzeDay, type CalendarEvent } from '@/lib/proactive/scheduleAnalyzer'

export const dynamic = 'force-dynamic'

/**
 * GET /api/briefing — generate today's morning briefing
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const today = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  const dayStart = `${today}T00:00:00`
  const dayEnd = `${today}T23:59:59`

  // Fetch today's events
  const { data: events } = await supabase
    .from('user_events')
    .select('id, title, start_time, end_time')
    .eq('user_id', user.id)
    .gte('start_time', dayStart)
    .lte('start_time', dayEnd)
    .order('start_time')

  const calEvents: CalendarEvent[] = (events ?? []).map(e => ({
    id: e.id,
    title: e.title ?? 'Untitled',
    start_time: e.start_time,
    end_time: e.end_time,
    location: e.location ?? null,
  }))

  // Fetch inbox messages (unread + recent)
  const { data: inboxMessages } = await supabase
    .from('inbox_messages')
    .select('is_read, category, priority_score, subject')
    .eq('user_id', user.id)
    .gte('received_at', `${today}T00:00:00`)

  // Fetch pending suggestions
  const { data: suggestions } = await supabase
    .from('agent_suggestions')
    .select('type, title, description')
    .eq('user_id', user.id)
    .eq('status', 'pending')

  // Analyze schedule
  const issues = analyzeDay(calEvents)

  // Load user settings for working hours
  const { data: settings } = await supabase
    .from('user_settings')
    .select('timezone')
    .eq('user_id', user.id)
    .single()

  const briefing = generateBriefing(
    calEvents,
    inboxMessages ?? [],
    suggestions ?? [],
    issues,
    today,
    { timezone: settings?.timezone }
  )

  return NextResponse.json(briefing)
}
