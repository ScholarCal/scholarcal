import { describe, expect, it } from 'vitest'
import { dedupeScheduleUploadCalendarCopies, type LocalScheduleRow } from './localScheduleDedup'

const row = (overrides: Partial<LocalScheduleRow> = {}): LocalScheduleRow => ({
  user_id: 'student-1',
  title: 'Methods of Calculus',
  start_time: '2026-09-16T19:00:00.000Z',
  end_time: '2026-09-16T19:50:00.000Z',
  source: 'schedule_upload_ai',
  shared_calendar_id: null,
  all_day: false,
  ...overrides,
})

describe('dedupeScheduleUploadCalendarCopies', () => {
  it('TC-CAL-D1: prefers the shared copy of the same imported class occurrence', () => {
    const personal = row()
    const shared = row({ shared_calendar_id: 'shared-1' })

    expect(dedupeScheduleUploadCalendarCopies([personal, shared])).toEqual([shared])
  })

  it('TC-CAL-D2: keeps matching events from different people', () => {
    const mine = row()
    const theirs = row({ user_id: 'student-2', shared_calendar_id: 'shared-1' })

    expect(dedupeScheduleUploadCalendarCopies([mine, theirs])).toEqual([mine, theirs])
  })

  it('TC-CAL-D3: keeps deliberate non-imported and shared-to-shared placements', () => {
    const manualPersonal = row({ source: 'manual' })
    const manualShared = row({ source: 'manual', shared_calendar_id: 'shared-1' })
    const firstShared = row({ shared_calendar_id: 'shared-1' })
    const secondShared = row({ shared_calendar_id: 'shared-2' })

    expect(dedupeScheduleUploadCalendarCopies([
      manualPersonal,
      manualShared,
      firstShared,
      secondShared,
    ])).toEqual([manualPersonal, manualShared, firstShared, secondShared])
  })
})
