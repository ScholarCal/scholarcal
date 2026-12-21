import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))

import { planRepair, type CandidateRow, type UserSettings } from './repairMissingReminders'

const NOW = new Date('2026-11-19T15:00:00Z')

function row(overrides: Partial<CandidateRow> = {}): CandidateRow {
  return {
    id: 'e1', user_id: 'user-with-defaults', title: 'Class', start_time: '2026-11-20T15:00:00Z',
    end_time: '2026-11-20T16:00:00Z', all_day: false, status: 'confirmed', source: 'ai',
    created_at: '2026-09-01T00:00:00Z', version: 1, reminder_schedule: [], ...overrides,
  }
}

const settings = new Map<string, UserSettings>([
  ['user-with-defaults', { user_id: 'user-with-defaults', default_reminder_minutes: [15] } as UserSettings],
  ['user-empty', { user_id: 'user-empty', default_reminder_minutes: [] } as UserSettings],
])

describe('repairMissingReminders planRepair', () => {
  it('repairs pre-fix assistant rows and any schedule-upload row with the account default', () => {
    const plan = planRepair([
      row(),
      row({ id: 'u1', source: 'schedule_upload_ai', created_at: '2026-11-01T00:00:00Z' }),
    ], settings, NOW)
    expect(plan.repairs.map((r) => [r.row.id, r.schedule])).toEqual([
      ['e1', [{ offset_minutes: 15 }]],
      ['u1', [{ offset_minutes: 15 }]],
    ])
  })

  it('leaves post-fix assistant rows, other sources, set schedules and inactive rows alone', () => {
    const plan = planRepair([
      row({ id: 'post', created_at: '2026-09-23T21:11:48Z' }),
      row({ id: 'ical', source: 'ical_subscription' }),
      row({ id: 'set', reminder_schedule: [{ offset_minutes: 15 }] }),
      row({ id: 'canceled', status: 'canceled' }),
    ], settings, NOW)
    expect(plan.repairs).toEqual([])
    expect(plan.skippedOther.notEligible).toBe(4)
  })

  it('skips events starting within 2 minutes and reports owners without defaults', () => {
    const plan = planRepair([
      row({ id: 'soon', start_time: '2026-11-19T15:01:30Z' }),
      row({ id: 'empty', user_id: 'user-empty' }),
      row({ id: 'all-day-empty', user_id: 'user-empty', all_day: true }),
      row({ id: 'missing', user_id: 'user-missing' }),
    ], settings, NOW)
    expect(plan.repairs).toEqual([])
    expect(plan.skippedOther.tooSoon).toBe(1)
    expect([...plan.skippedNoDefaults]).toEqual([['user-empty', 2], ['user-missing', 1]])
  })

  it('leaves rows edited after creation alone: their reminders may have been cleared on purpose', () => {
    const plan = planRepair([row({ id: 'edited', version: 3 })], settings, NOW)
    expect(plan.repairs).toEqual([])
    expect(plan.skippedOther.edited).toBe(1)
  })

  it('uses the all-day defaults for an all-day event of an owner with defaults', () => {
    const plan = planRepair([row({ all_day: true })], settings, NOW)
    expect(plan.repairs[0].schedule).toEqual([
      { local_time: '20:00', day_relation: 'day_before' },
      { local_time: '09:00', day_relation: 'event_day' },
    ])
  })
})
