import { describe, expect, it } from 'vitest'
import { changedLocalToServer, serverToLocal } from './mappers'
import { SETTINGS_DEFAULTS } from './schema'
import type { Settings } from '@/types/settings'

describe('calendar scroll direction setting', () => {
  it('TC-SCR-01: rows without the column read as vertical', () => {
    expect(serverToLocal({ ...SETTINGS_DEFAULTS }).calendarScrollDirection).toBe('vertical')
    expect(serverToLocal({ ...SETTINGS_DEFAULTS, calendar_scroll_direction: 'horizontal' }).calendarScrollDirection).toBe('horizontal')
  })

  it('TC-SCR-02: is only sent when it changed', () => {
    const initial = { ...serverToLocal({ ...SETTINGS_DEFAULTS }) } as Settings
    expect(changedLocalToServer(initial, initial)).not.toHaveProperty('calendar_scroll_direction')
    expect(changedLocalToServer({ ...initial, calendarScrollDirection: 'horizontal' }, initial))
      .toEqual({ calendar_scroll_direction: 'horizontal' })
  })
})
