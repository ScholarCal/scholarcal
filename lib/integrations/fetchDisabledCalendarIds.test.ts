import { describe, expect, it, vi } from 'vitest'
import { fetchDisabledCalendarIds } from './types'

function fakeDb(result: { data: unknown; error: unknown }) {
  const eq2 = vi.fn(async () => result)
  const eq1 = vi.fn(() => ({ eq: eq2 }))
  const select = vi.fn(() => ({ eq: eq1 }))
  return { from: vi.fn(() => ({ select })) } as any
}

describe('fetchDisabledCalendarIds', () => {
  it('TC-FDC-01: returns the set of disabled calendar external ids', async () => {
    const db = fakeDb({
      data: [{ external_id: 'en.usa#holiday@group.v.calendar.google.com' }, { external_id: 'cal-2' }],
      error: null,
    })

    const disabled = await fetchDisabledCalendarIds(db, 'conn-1')

    expect(disabled.has('en.usa#holiday@group.v.calendar.google.com')).toBe(true)
    expect(disabled.has('cal-2')).toBe(true)
    expect(disabled.size).toBe(2)
  })

  it('TC-FDC-02: lookup failure degrades to an empty set (sync proceeds)', async () => {
    const db = fakeDb({ data: null, error: { message: 'boom' } })

    const disabled = await fetchDisabledCalendarIds(db, 'conn-1')

    expect(disabled.size).toBe(0)
  })
})
