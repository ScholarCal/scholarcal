import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const syncEventReminderQueue = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/notifications/reminderQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/reminderQueue')>()),
  syncEventReminderQueue,
}))

import { defaultScheduleForNewEvent, enqueueNewEventReminders } from './newEventReminders'

function settingsDb(settings: Record<string, unknown> | null) {
  const chain: any = {}
  chain.select = vi.fn(() => chain)
  chain.eq = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => ({ data: settings, error: null }))
  return { from: vi.fn(() => chain) }
}

describe('newEventReminders (REM-012)', () => {
  it('resolves the owner default for a timed event and the all-day defaults for an all-day one', async () => {
    const db = settingsDb({ default_reminder_minutes: [15, 60] })
    await expect(defaultScheduleForNewEvent(db, 'user-1', { start_time: '2026-12-01T15:00:00Z' }))
      .resolves.toEqual([{ offset_minutes: 15 }, { offset_minutes: 60 }])
    await expect(defaultScheduleForNewEvent(db, 'user-1', { start_time: '2026-12-01T00:00:00Z', all_day: true }))
      .resolves.toEqual([
        { local_time: '20:00', day_relation: 'day_before' },
        { local_time: '09:00', day_relation: 'event_day' },
      ])
  })

  it('keeps an empty account default empty (an intentional "no default times" preference)', async () => {
    await expect(defaultScheduleForNewEvent(settingsDb({ default_reminder_minutes: [] }), 'user-1', { start_time: '2026-12-01T15:00:00Z' }))
      .resolves.toEqual([])
  })

  it('enqueues only non-empty schedules and never throws', async () => {
    const event = { id: 'e1', user_id: 'u1', title: 'Sync', start_time: '2026-12-01T15:00:00Z', reminder_schedule: [] }
    await expect(enqueueNewEventReminders({}, event)).resolves.toBeNull()
    expect(syncEventReminderQueue).not.toHaveBeenCalled()

    syncEventReminderQueue.mockRejectedValueOnce(new Error('queue down'))
    await expect(enqueueNewEventReminders({}, { ...event, reminder_schedule: [{ offset_minutes: 15 }] }))
      .resolves.toBe('queue down')
  })

  it('the agent-booking respond route stamps and enqueues default reminders on the negotiated event', () => {
    // The route's insert helper is private; pin the wiring on its source.
    const source = readFileSync(
      path.join(process.cwd(), 'app/api/agent-bookings/negotiations/[id]/respond/route.ts'),
      'utf8',
    )
    expect(source).toMatch(/defaultScheduleForNewEvent\(/)
    expect(source).toMatch(/reminder_schedule: reminderSchedule/)
    expect(source).toMatch(/enqueueNewEventReminders\(/)
  })
})
