import { describe, expect, it, vi } from 'vitest'

const syncEventReminderQueue = vi.hoisted(() => vi.fn(async () => ({ created: 1 })))
vi.mock('./reminderQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reminderQueue')>()),
  syncEventReminderQueue,
}))

import { ReminderSettingsReconciler } from './reminderSettingsReconciler'

function dbWithEvents(events: any[]) {
  const query: any = {}
  for (const method of ['select', 'eq', 'gt', 'not', 'order']) query[method] = vi.fn(() => query)
  query.limit = vi.fn(async () => ({ data: events, error: null }))
  return { from: vi.fn(() => query) }
}

describe('ReminderSettingsReconciler', () => {
  it('replans upcoming schedules with one shared settings object', async () => {
    const events = [
      { id: 'event-1', user_id: 'user-1', reminder_schedule: [{ offset_minutes: 10 }] },
      { id: 'event-2', user_id: 'user-1', reminder_schedule: [{ offset_minutes: 30 }] },
    ]
    const db = dbWithEvents(events)
    const settings = { notify_in_app: true, notify_email: true }

    const result = await new ReminderSettingsReconciler(db, 'user-1', settings)
      .reconcileUpcoming({ now: new Date('2026-08-03T12:00:00Z') })

    expect(result).toEqual({ scanned: 2, replanned: 2, failed: 0, truncated: false })
    expect(syncEventReminderQueue).toHaveBeenCalledTimes(2)
    expect(syncEventReminderQueue).toHaveBeenCalledWith(expect.objectContaining({
      settingsOverride: settings,
    }))
  })

  it('isolates one failed event instead of abandoning the rest', async () => {
    syncEventReminderQueue
      .mockRejectedValueOnce(new Error('queue unavailable'))
      .mockResolvedValueOnce({ created: 1 } as any)
    const db = dbWithEvents([
      { id: 'event-1', user_id: 'user-1' },
      { id: 'event-2', user_id: 'user-1' },
    ])

    const result = await new ReminderSettingsReconciler(db, 'user-1', { notify_in_app: true })
      .reconcileUpcoming()

    expect(result).toMatchObject({ scanned: 2, replanned: 1, failed: 1 })
  })
})
