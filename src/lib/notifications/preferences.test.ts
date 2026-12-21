import { describe, expect, it } from 'vitest'
import { foregroundNotificationsMuted } from './preferences'
describe('foreground device mute', () => {
  it('expires without affecting the sound preference', () => {
    const prefs={soundEnabled:true,soundVariant:'default' as const,mutedUntil:2000}
    expect(foregroundNotificationsMuted(prefs,1999)).toBe(true)
    expect(foregroundNotificationsMuted(prefs,2000)).toBe(false)
    expect(prefs.soundEnabled).toBe(true)
  })
})
