/**
 * TC-REM-01: due reminder returned when inside tolerance window and not yet sent
 * TC-REM-02: already-sent offset skipped (idempotent)
 * TC-REM-03: quiet hours suppress all reminders for that run
 * TC-REM-04: offset outside tolerance window is not returned
 * TC-REM-05: midnight-spanning quiet hours handled correctly
 * TC-REM-06: quiet hours disabled → reminders fire even during window
 * TC-REM-07: multiple offsets — only due ones returned
 * TC-REM-08: buildRemindedAtUpdate merges correctly
 */

import { describe, it, expect } from 'vitest'
import {
  computeDueReminders,
  isInQuietHours,
  nextQuietHoursEnd,
  buildRemindedAtUpdate,
  type EventInput,
  type QuietHours,
  type DueReminder,
} from './planner'

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(overrides: Partial<EventInput> = {}): EventInput {
  return {
    id: 'evt-1',
    title: 'Team Meeting',
    start_time: '2026-02-26T15:00:00Z',
    reminder_schedule: [{ offset_minutes: 30 }],
    reminded_at: {},
    ...overrides,
  }
}

const NO_QUIET: QuietHours = { enabled: false, start: '22:00', end: '08:00' }
const TZ = 'UTC'

// fire_at for 30-min offset: 2026-02-26T14:30:00Z
const FIRE_AT = new Date('2026-02-26T14:30:00Z')
// "now" exactly at fire_at
const NOW_AT_FIRE = new Date(FIRE_AT)
// tolerance window: ±7.5 minutes (15-min cron / 2)
const TOLERANCE = 15

// ── TC-REM-01 ─────────────────────────────────────────────────────────────────

describe('computeDueReminders', () => {
  it('TC-REM-01: returns reminder when in window, not yet sent, no quiet hours', () => {
    const event = makeEvent()
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(1)
    expect(due[0].offset_minutes).toBe(30)
    expect(due[0].event_id).toBe('evt-1')
    expect(due[0].event_title).toBe('Team Meeting')
    expect(due[0].fire_at.toISOString()).toBe('2026-02-26T14:30:00.000Z')
  })

  // TC-REM-02
  it('TC-REM-02: skips offset already present in reminded_at (idempotent)', () => {
    const event = makeEvent({
      reminded_at: { '30': '2026-02-26T14:30:00Z' },
    })
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(0)
  })

  // TC-REM-03
  it('TC-REM-03: suppresses all reminders when now is inside quiet hours', () => {
    const quietHours: QuietHours = { enabled: true, start: '14:00', end: '16:00' }
    // NOW_AT_FIRE is 14:30 UTC — inside 14:00–16:00 quiet window
    const event = makeEvent()
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, quietHours, TZ)
    expect(due).toHaveLength(0)
  })

  // TC-REM-04
  it('TC-REM-04: skips offset outside tolerance window (too early)', () => {
    // now is 60 minutes before fire_at (well outside ±7.5 min window)
    const earlyNow = new Date(FIRE_AT.getTime() - 60 * 60 * 1000)
    const event = makeEvent()
    const due = computeDueReminders(event, earlyNow, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(0)
  })

  it('TC-REM-04b: skips offset outside tolerance window (too late)', () => {
    // now is 60 minutes after fire_at
    const lateNow = new Date(FIRE_AT.getTime() + 60 * 60 * 1000)
    const event = makeEvent()
    const due = computeDueReminders(event, lateNow, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(0)
  })

  // TC-REM-06
  it('TC-REM-06: quiet hours disabled → reminder fires even at 22:30 (quiet start hour)', () => {
    const quietOff: QuietHours = { enabled: false, start: '22:00', end: '08:00' }
    // event starts at 23:00 UTC, 30-min offset → fire_at 22:30 UTC
    const event = makeEvent({ start_time: '2026-02-26T23:00:00Z' })
    const fireAt2230 = new Date('2026-02-26T22:30:00Z')
    const due = computeDueReminders(event, fireAt2230, TOLERANCE, quietOff, TZ)
    expect(due).toHaveLength(1)
  })

  // TC-REM-07: multiple offsets
  it('TC-REM-07: multiple offsets — only the one in window is returned', () => {
    const event = makeEvent({
      reminder_schedule: [
        { offset_minutes: 10 },  // fire_at = 14:50 (not in window at 14:30)
        { offset_minutes: 30 },  // fire_at = 14:30 (in window)
        { offset_minutes: 60 },  // fire_at = 14:00 (not in window at 14:30)
      ],
    })
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(1)
    expect(due[0].offset_minutes).toBe(30)
  })

  it('TC-REM-07b: two offsets both in window are both returned', () => {
    // Event at 15:00, now=14:30 UTC
    // offset 30 → fire_at 14:30 ✓
    // offset 32 → fire_at 14:28 (within ±7.5 min of 14:30) ✓
    const event = makeEvent({
      reminder_schedule: [
        { offset_minutes: 30 },
        { offset_minutes: 32 },
      ],
    })
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(2)
    expect(due.map(d => d.offset_minutes).sort((a, b) => a - b)).toEqual([30, 32])
  })

  it('partial reminded_at — only unset offsets returned', () => {
    const event = makeEvent({
      reminder_schedule: [
        { offset_minutes: 30 },
        { offset_minutes: 32 },
      ],
      reminded_at: { '30': '2026-02-26T14:30:00Z' }, // 30 already sent
    })
    const due = computeDueReminders(event, NOW_AT_FIRE, TOLERANCE, NO_QUIET, TZ)
    expect(due).toHaveLength(1)
    expect(due[0].offset_minutes).toBe(32)
  })
})

// ── isInQuietHours ────────────────────────────────────────────────────────────

describe('isInQuietHours', () => {
  // TC-REM-05: midnight-spanning quiet hours
  it('TC-REM-05a: midnight-spanning quiet hours — 23:00 is inside 22:00→08:00', () => {
    const qh: QuietHours = { enabled: true, start: '22:00', end: '08:00' }
    const t = new Date('2026-02-26T23:00:00Z') // 23:00 UTC
    expect(isInQuietHours(t, qh, 'UTC')).toBe(true)
  })

  it('TC-REM-05b: midnight-spanning quiet hours — 07:59 is inside 22:00→08:00', () => {
    const qh: QuietHours = { enabled: true, start: '22:00', end: '08:00' }
    const t = new Date('2026-02-26T07:59:00Z')
    expect(isInQuietHours(t, qh, 'UTC')).toBe(true)
  })

  it('TC-REM-05c: midnight-spanning quiet hours — 08:00 is outside 22:00→08:00', () => {
    const qh: QuietHours = { enabled: true, start: '22:00', end: '08:00' }
    const t = new Date('2026-02-26T08:00:00Z')
    expect(isInQuietHours(t, qh, 'UTC')).toBe(false)
  })

  it('same-day window — 14:30 is inside 14:00→16:00', () => {
    const qh: QuietHours = { enabled: true, start: '14:00', end: '16:00' }
    const t = new Date('2026-02-26T14:30:00Z')
    expect(isInQuietHours(t, qh, 'UTC')).toBe(true)
  })

  it('same-day window — 16:00 is outside 14:00→16:00', () => {
    const qh: QuietHours = { enabled: true, start: '14:00', end: '16:00' }
    const t = new Date('2026-02-26T16:00:00Z')
    expect(isInQuietHours(t, qh, 'UTC')).toBe(false)
  })

  it('disabled quiet hours → always false', () => {
    const qh: QuietHours = { enabled: false, start: '00:00', end: '23:59' }
    const t = new Date('2026-02-26T12:00:00Z')
    expect(isInQuietHours(t, qh, 'UTC')).toBe(false)
  })

  it('TC-REM-09: resolves the end of a midnight-spanning quiet window', () => {
    const qh: QuietHours = { enabled: true, start: '22:00', end: '08:00' }
    const result = nextQuietHoursEnd(new Date('2026-02-26T23:18:42Z'), qh, 'UTC')
    expect(result?.toISOString()).toBe('2026-02-27T08:00:00.000Z')
  })

  it('TC-REM-10: does not defer when already outside quiet hours', () => {
    const qh: QuietHours = { enabled: true, start: '22:00', end: '08:00' }
    expect(nextQuietHoursEnd(new Date('2026-02-26T12:00:00Z'), qh, 'UTC')).toBeNull()
  })
})

// ── buildRemindedAtUpdate ─────────────────────────────────────────────────────

describe('buildRemindedAtUpdate', () => {
  // TC-REM-08
  it('TC-REM-08: merges newly sent reminders into existing map', () => {
    const existing: Record<string, string> = {
      '1440': '2026-02-25T15:00:00Z',
    }
    const sent: DueReminder[] = [
      {
        event_id: 'evt-1',
        event_title: 'Meeting',
        offset_minutes: 30,
        fire_at: new Date('2026-02-26T14:30:00Z'),
      },
    ]
    const sentAt = new Date('2026-02-26T14:31:00Z')
    const result = buildRemindedAtUpdate(existing, sent, sentAt)

    expect(result['1440']).toBe('2026-02-25T15:00:00Z') // preserved
    expect(result['30']).toBe('2026-02-26T14:31:00.000Z')  // new entry
    expect(Object.keys(result)).toHaveLength(2)
  })

  it('does not mutate the existing object', () => {
    const existing: Record<string, string> = { '30': '2026-02-26T14:30:00Z' }
    const sentAt = new Date()
    buildRemindedAtUpdate(existing, [], sentAt)
    expect(Object.keys(existing)).toHaveLength(1)
  })
})
