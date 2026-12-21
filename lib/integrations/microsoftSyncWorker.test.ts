import { describe, expect, it } from 'vitest'
import { isSupportedMicrosoftSyncCursor } from './microsoftSyncWorker'

describe('microsoftSyncWorker cursor compatibility', () => {
  it('accepts calendarView delta cursors for the primary calendar', () => {
    expect(
      isSupportedMicrosoftSyncCursor('https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=abc')
    ).toBe(true)
  })

  it('accepts calendarView delta cursors for secondary calendars', () => {
    expect(
      isSupportedMicrosoftSyncCursor('https://graph.microsoft.com/v1.0/me/calendars/cal-123/calendarView/delta?$deltatoken=abc')
    ).toBe(true)
  })

  it('rejects legacy events delta cursors', () => {
    expect(
      isSupportedMicrosoftSyncCursor('https://graph.microsoft.com/v1.0/me/calendars/cal-123/events/delta?$deltatoken=legacy')
    ).toBe(false)
  })
})
