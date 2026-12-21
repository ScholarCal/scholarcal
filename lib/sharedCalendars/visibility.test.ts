import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { filterToVisibleCalendars, parseVisibleCalendarIds } from './visibility'

const CALENDARS = [
  { id: 'personal', name: 'Personal' },
  { id: 'shared-1', name: 'Hanna and Ethan' },
  { id: 'shared-2', name: 'Work' },
]

describe('shared calendar visibility projection', () => {
  it('hydrates the saved eye-toggle projection before the first calendar query', () => {
    const dashboard = readFileSync(resolve(process.cwd(), 'app/(app)/dashboard/page.tsx'), 'utf8')
    expect(dashboard).toContain(
      '() => readVisibleCalendarIds() ?? [PERSONAL_CALENDAR_ID]',
    )
  })

  it('preserves an explicit empty selection instead of treating it as show all', () => {
    expect(parseVisibleCalendarIds('[]')).toEqual([])
    expect(filterToVisibleCalendars(CALENDARS, [])).toEqual([])
  })

  it('offers only calendars that are currently visible', () => {
    expect(filterToVisibleCalendars(CALENDARS, ['shared-1'])).toEqual([
      { id: 'shared-1', name: 'Hanna and Ethan' },
    ])
  })

  it('shows all calendars when no visibility preference has been saved yet', () => {
    expect(filterToVisibleCalendars(CALENDARS, null)).toEqual(CALENDARS)
  })

  it('rejects malformed storage and removes duplicate or invalid ids', () => {
    expect(parseVisibleCalendarIds('not-json')).toBeNull()
    expect(parseVisibleCalendarIds('["shared-1", "shared-1", "", 7]')).toEqual(['shared-1'])
  })
})
