import { describe, expect, it } from 'vitest'
import { isSyncedReminderSource } from './reminderSources'

describe('isSyncedReminderSource', () => {
  it('recognizes live calendar integrations', () => {
    for (const source of ['google', 'microsoft', 'canvas', 'caldav', 'ical', 'ical_subscription']) {
      expect(isSyncedReminderSource(source)).toBe(true)
    }
  })

  it('does not classify ScholarCal or one-off imports as live sync', () => {
    for (const source of ['ai', 'manual', 'ical_import', null, undefined]) {
      expect(isSyncedReminderSource(source)).toBe(false)
    }
  })
})
