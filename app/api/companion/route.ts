import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canUseDesktopCompanion, canUseKnowledgeSearch } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { deckOpenReminders } from '@/lib/companion/flashcardDecks'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  isAgentCompanionRecordingEnabled,
  pendingRecordingRequestForCompanion,
  touchCompanionPresence,
} from '@/lib/companion/recordingRequests'

import { eventEmoji, reminderStartsAt, withEventEmoji } from '../../../supabase/functions/_shared/pushPresentation'
import { calendarSelected, companionCalendarKey, readHiddenCalendars } from '@/lib/companion/calendars'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({}, { status: 401 })
  const userId = auth.user.id
  const tier = await resolveFreshBillingTier(userId)
  if (!canUseDesktopCompanion(tier)) {
    return NextResponse.json({}, { status: 403 })
  }

  const now = Date.now()
  const db = auth.supabase as any
  const [events, tasks, decks] = await Promise.all([
    db.from('notification_queue').select('id,title,body,payload').eq('user_id', userId)
      .eq('channel', 'in_app').eq('entity_type', 'event').eq('status', 'sent')
      .gte('sent_at', new Date(now - 5 * 60_000).toISOString()).order('sent_at').limit(25),
    db.from('tasks').select('id,title,due_at').eq('user_id', userId)
      .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
      .gte('due_at', new Date(now).toISOString())
      .lte('due_at', new Date(now + 15 * 60_000).toISOString()).order('due_at').limit(25),
    deckOpenReminders(db, userId, now).catch(() => []),
  ])
  if (events.error || tasks.error) return NextResponse.json({}, { status: 503 })
  // CMP-REC-002: this poll marks the companion as connected and hands it any
  // pending agent recording request. Best-effort: it never breaks reminders.
  let recordingRequest: Awaited<ReturnType<typeof pendingRecordingRequestForCompanion>> = null
  if (isAgentCompanionRecordingEnabled()) {
    try {
      const admin = createAdminClient()
      const at = new Date(now)
      await touchCompanionPresence(admin, userId, at)
      recordingRequest = await pendingRecordingRequestForCompanion(admin, userId, at)
    } catch { /* The next poll retries. */ }
  }
  // CMP-014: no reminders for calendars unticked in the companion.
  const hidden = await readHiddenCalendars(db, userId)
  let eventRows = events.data as Array<{ id: string; title: string; body: string; payload?: Record<string, unknown> }>
  if (hidden) {
    const ids = [...new Set(eventRows.map((row) => row.payload?.event_id).filter((id): id is string => typeof id === 'string'))]
    const keys = new Map<string, string>()
    if (ids.length) {
      const [own, external] = await Promise.all([
        db.from('user_events').select('id,shared_calendar_id').eq('user_id', userId).in('id', ids),
        db.from('external_events').select('id,provider,external_calendar_id').eq('user_id', userId).in('id', ids),
      ])
      for (const row of own.data ?? []) keys.set(row.id, companionCalendarKey(row))
      for (const row of external.data ?? []) keys.set(row.id, companionCalendarKey(row))
    }
    eventRows = eventRows.filter((row) => {
      const id = row.payload?.event_id
      return typeof id !== 'string' || calendarSelected(keys.get(id) ?? 'scholarcal', hidden)
    })
  }
  // CMP-010: asking and prep cards read the knowledge index (Pro and dev).
  const knowledge = canUseKnowledgeSearch(tier)
  return NextResponse.json({ userId, ...(recordingRequest ? { recordingRequest } : {}), capabilities: { ask: knowledge, prep: knowledge }, hidden_calendar_ids: hidden, reminders: [
    ...decks,
    ...eventRows.map((event) => {
      const starts = reminderStartsAt(event.payload)
      const title = event.payload?.title
      const eventId = event.payload?.event_id
      const card = starts !== null && typeof title === 'string' && typeof eventId === 'string'
        ? { kind: 'event', id: eventId, title, starts } : undefined
      // NTF-015: the event's theme emoji leads the bubble ("✝️ … starts in 15 minutes.").
      const text = event.body || event.title
      const emoji = eventEmoji({ title: typeof title === 'string' ? title : text, description: typeof event.payload?.description === 'string' ? event.payload.description : null })
      return { id: event.id, text: typeof title === 'string' && /^\s*\p{Extended_Pictographic}/u.test(title) ? text : withEventEmoji(text, emoji), card }
    }),
    ...tasks.data.map((t: {id: string; title: string; due_at: string}) => ({
      card: { kind: 'task', id: t.id, title: t.title, starts: Date.parse(t.due_at) },
      id: t.id + t.due_at, text: withEventEmoji(t.title + ' is due in ' + Math.max(1, Math.ceil((Date.parse(t.due_at) - now) / 60000)) + ' min.', eventEmoji({ title: t.title, type: 'task' })),
    })),
  ] }, { headers: { 'Cache-Control': 'private, no-store' } })
}
