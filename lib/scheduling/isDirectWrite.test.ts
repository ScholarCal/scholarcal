import { describe, expect, it } from 'vitest'
import { isDirectWrite } from './schema'

describe('isDirectWrite', () => {
  it('TC-DW-01: fully-specified create intent returns true', () => {
    expect(
      isDirectWrite({
        action: 'create',
        event: {
          title: 'Team Meeting',
          date: '2026-03-10',
          start_time: '14:00',
          end_time: '15:00',
          participants: [] as string[],
          tags: [] as string[],
          reminder_minutes: [] as number[],
        },
      })
    ).toBe(true)
  })

  it('TC-DW-02: create intent missing end_time returns false', () => {
    expect(
      isDirectWrite({
        action: 'create',
        event: {
          title: 'Team Meeting',
          date: '2026-03-10',
          start_time: '14:00',
          // end_time omitted
        },
      } as any)
    ).toBe(false)
  })

  it('TC-DW-03: study_plan action returns false', () => {
    expect(
      isDirectWrite({
        action: 'study_plan',
        subject: 'exam',
        due_date_iso: '2026-03-10',
        estimated_hours: 2,
      })
    ).toBe(false)
  })

  it('TC-DW-03b: study_blocks action returns false', () => {
    expect(
      isDirectWrite({
        action: 'study_blocks',
        block_count: 2,
        subjects: ['Math homework', 'Computer logic design lab'],
        duration_minutes: 60,
        time_window: 'later_today',
      })
    ).toBe(false)
  })

  it('TC-DW-04: draft_email action returns false', () => {
    expect(
      isDirectWrite({
        action: 'draft_email',
        subject: 'Hi Professor',
        body: 'Hello,\n\nRegards,\n[Your name]',
      })
    ).toBe(false)
  })

  it('TC-DW-05: create intent with empty title returns false', () => {
    expect(
      isDirectWrite({
        action: 'create',
        event: {
          title: '',
          date: '2026-03-10',
          start_time: '14:00',
          end_time: '15:00',
          participants: [] as string[],
          tags: [] as string[],
          reminder_minutes: [] as number[],
        },
      })
    ).toBe(false)
  })

  it('TC-DW-06: all-day create without clock times returns true', () => {
    expect(
      isDirectWrite({
        action: 'create',
        event: {
          title: "My brother's birthday",
          date: '2026-07-30',
          all_day: true,
        },
      } as any)
    ).toBe(true)
  })

  it('TC-DW-07: all-day create without a date returns false', () => {
    expect(
      isDirectWrite({
        action: 'create',
        event: {
          title: "My brother's birthday",
          all_day: true,
        },
      } as any)
    ).toBe(false)
  })
})
