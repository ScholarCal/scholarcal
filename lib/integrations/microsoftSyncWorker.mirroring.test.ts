import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

vi.mock('./microsoft', () => ({
  getMicrosoftConnection: vi.fn(async () => ({ id: 'connection', syncCursor: null, accessToken: 'old' })),
  ensureFreshToken: vi.fn(async (_db, connection) => connection),
  listCalendars: vi.fn(async () => []),
  listEvents: vi.fn(),
  markCancelledEvents: vi.fn(async () => 0),
}))
vi.mock('./microsoftBookings', () => ({
  listMicrosoftBookingsEvents: vi.fn(async () => ({ events: [], errors: [] })),
}))
vi.mock('./types', async importOriginal => ({
  ...await importOriginal<Record<string, unknown>>(),
  fetchDisabledCalendarIds: vi.fn(async () => new Set()),
  upsertExternalEvents: vi.fn(async () => ({ inserted: 3, updated: 0, unchanged: 0, updatedExternalIds: [] })),
}))
vi.mock('./replicaProjectionFilter', () => ({
  excludeCanonicalReplicaOccurrences: vi.fn(async (_db, args) => args.events),
}))
vi.mock('@/lib/notifications/defaultReminders', () => ({
  loadReminderDefaults: vi.fn(async () => ({ synced_event_reminders: true })),
  applyDefaultRemindersToSyncedEvent: vi.fn(async () => undefined),
}))
import { listCalendars, listEvents } from './microsoft'
import { applyDefaultRemindersToSyncedEvent, loadReminderDefaults } from '@/lib/notifications/defaultReminders'
import { runMicrosoftSync } from './microsoftSyncWorker'

describe('ACC-PERF-006 Microsoft mirroring', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['success', 'linked', 'lookup', 'insert', 'link', 'audit'] as const)(
    'preserves provider eligibility, reminders and partial failures: %s', async failure => {
      const events = ['all-day', 'timed', 'holiday'].map((title, index) => ({
        userId: 'owner', provider: 'microsoft' as const, title,
        externalCalendarId: index === 2 ? 'holidays' : 'primary',
        externalEventId: String(index), sourceType: 'event' as const,
        description: null, location: null, timezone: 'UTC', status: 'confirmed',
        startTime: '2026-10-03T00:00:00Z', endTime: '2026-10-04T00:00:00Z',
        allDay: index === 0, sourceMetadata: {}, contentHash: String(index),
        lastSeenAt: '2026-10-02T00:00:00Z', isStale: false,
        createdAt: '2026-10-02T00:00:00Z', updatedAt: '2026-10-02T00:00:00Z',
      }))
      vi.mocked(listEvents).mockResolvedValue({
        events, syncCursors: {}, cancelledByCalendar: {}, errors: [],
      })
      const rows = events.map(event => ({
        id: 'ext-' + event.externalEventId, provider: 'microsoft',
        external_calendar_id: event.externalCalendarId,
        external_event_id: event.externalEventId, all_day: event.allDay,
      }))
      const inserted: Array<Record<string, unknown>> = []
      const audits: Array<Array<Record<string, unknown>>> = []
      const links: Array<Record<string, unknown>> = []
      let reads = 0
      const db = { from: (table: string) => {
        const q: any = {
          eq: () => q, gte: () => q, select: () => q, update: () => q,
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({ data: table === 'external_events' ? rows : null, error: null }).then(resolve),
        }
        if (table === 'sync_runs') q.insert = () => ({
          select: () => ({ single: async () => ({ data: { id: 'run' }, error: null }) }),
        })
        if (table === 'event_links') {
          q.in = () => q
          q.order = () => q
          q.range = async (start: number) => {
            reads++
            return {
              data: failure === 'linked' && start === 0 ? [{ external_event_id: 'ext-0' }] : [],
              error: failure === 'lookup' ? { message: 'lookup failed' } : null,
            }
          }
          q.insert = async (row: Record<string, unknown>) => {
            links.push(row)
            return { error: failure === 'link' ? { message: 'link failed' } : null }
          }
        }
        if (table === 'user_events') q.insert = (row: Record<string, unknown>) => {
          inserted.push(row)
          const failed = failure === 'insert' && inserted.length === 1
          return { select: () => ({ single: async () => ({
            data: failed ? null : { id: 'ue-' + inserted.length },
            error: failed ? { message: 'insert failed' } : null,
          }) }) }
        }
        if (table === 'audit_events') q.insert = async (batch: Array<Record<string, unknown>>) => {
          audits.push(batch)
          return { error: failure === 'audit' ? { message: 'audit failed' } : null }
        }
        return q
      } }
      const result = await runMicrosoftSync(db as unknown as SupabaseClient<Database>, 'owner')
      const created = failure === 'lookup' ? 0 : ['linked', 'insert'].includes(failure) ? 1 : 2
      expect(result.proposedCreated).toBe(created)
      expect(result.status).toBe(['success', 'linked'].includes(failure) ? 'success' : 'partial')
      if (!['success', 'linked'].includes(failure)) expect(result.error).toContain(failure + ' failed')
      expect(reads).toBe(failure === 'linked' ? 2 : 1)
      expect(inserted.every(row => row.title !== 'holiday')).toBe(true)
      expect(links).toHaveLength(created)
      expect(audits).toHaveLength(created ? 1 : 0)
      if (created) expect(audits[0]).toHaveLength(created)
      expect(loadReminderDefaults).toHaveBeenCalledTimes(1)
      expect(applyDefaultRemindersToSyncedEvent).toHaveBeenCalledTimes(created)
      if (failure === 'success') {
        expect(inserted[0]).toMatchObject({ all_day: true, source: 'microsoft', status: 'proposed' })
        expect(applyDefaultRemindersToSyncedEvent).toHaveBeenCalledWith(expect.objectContaining({
          settings: { synced_event_reminders: true },
          event: expect.objectContaining({ id: 'ue-1', all_day: true, source: 'microsoft' }),
        }))
      }
    },
  )
})

it('AST-041 records a Graph 401 during calendar discovery before event fetch', async () => {
  vi.mocked(listCalendars).mockRejectedValueOnce(new Error('MICROSOFT_AUTH_EXPIRED'))
  const db: any = { from: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), single: async () => ({ data: { id: 'run' } }),
    update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis() }
  expect((await runMicrosoftSync(db, 'owner')).status).toBe('failed')
  expect(db.update).toHaveBeenCalledWith({ status: 'expired', last_sync_error: 'MICROSOFT_AUTH_EXPIRED' })
  expect(db.eq).toHaveBeenCalledWith('access_token', 'old')
})
