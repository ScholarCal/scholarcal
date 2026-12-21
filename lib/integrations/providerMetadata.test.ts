import { describe, expect, it } from 'vitest'
import { mapProviderMetadata } from './providerMetadata'

describe('provider metadata mapping', () => {
  it('maps an arbitrary color and multiple reminders to Google', () => {
    const mapped = mapProviderMetadata({
      provider: 'google',
      color: '#eab308',
      reminderMinutes: [30, 60, 30],
    })
    expect(mapped.googleColorId).toBeTruthy()
    expect(mapped.reminderMinutes).toEqual([30, 60])
    expect(mapped.warnings[0]).toContain('Google mapped')
  })

  it('maps Outlook to one named category and warns about multiple reminders', () => {
    const mapped = mapProviderMetadata({
      provider: 'microsoft',
      color: '#3b82f6',
      reminderMinutes: [10, 30],
    })
    expect(mapped.microsoftCategory).toBe('ScholarCal Blue')
    expect(mapped.warnings).toContain('Microsoft supports one event reminder; the closest reminder was mapped.')
  })

  it('filters invalid provider reminder offsets without affecting ScholarCal rules', () => {
    expect(mapProviderMetadata({ provider: 'google', reminderMinutes: [-1, 0, 30, 999_999] }).reminderMinutes)
      .toEqual([30])
  })
})
