import { describe, expect, it } from 'vitest'
import { mergeEventWindow } from './eventWindow'
import { controlNextEvent } from './controlCenter'

const ev = (id: string, start: string, end?: string) => ({ id, provider: 'scholarcal', title: id, start_time: start, end_time: end ?? start })

describe('IOS-010 refreshed event windows', () => {
  it('TC-IOS-CTL-13: an event deleted on the server leaves the cache, so Control Center stops naming it', () => {
    const now = Date.parse('2026-11-20T12:00:00Z')
    const cached = [ev('meeting', '2026-11-21T15:00:00Z', '2026-11-21T16:00:00Z'), ev('lab', '2026-11-22T15:00:00Z', '2026-11-22T16:00:00Z')]
    expect(controlNextEvent(cached, now)?.id).toBe('meeting')
    // The refreshed month no longer contains the deleted meeting.
    const merged = mergeEventWindow(cached, [cached[1]], new Date('2026-10-26T00:00:00Z'), new Date('2026-12-07T00:00:00Z'))
    expect(merged.map((e) => e.id)).toEqual(['lab'])
    expect(controlNextEvent(merged, now)?.id).toBe('lab')
  })

  it('TC-IOS-CTL-14: events outside the refreshed window are kept; incoming rows replace cached ones', () => {
    const cached = [ev('january', '2027-01-10T15:00:00Z'), ev('edge', '2026-11-30T23:00:00Z', '2026-12-01T01:00:00Z'), ev('moved', '2026-11-05T10:00:00Z')]
    const moved = { ...ev('moved', '2026-11-06T10:00:00Z'), title: 'moved later' }
    const merged = mergeEventWindow(cached, [moved], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'))
    // "edge" crosses the window start, so its absence proves nothing: kept.
    expect(merged.map((e) => e.id).sort()).toEqual(['edge', 'january', 'moved'])
    expect(merged.find((e) => e.id === 'moved')?.title).toBe('moved later')
    // Same id from another provider is a different event.
    const other = mergeEventWindow([{ ...ev('x', '2027-02-01T00:00:00Z'), provider: 'google' }], [ev('x', '2027-02-01T00:00:00Z')], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'))
    expect(other).toHaveLength(2)
  })

  it('TC-IOS-CTL-17: a cached Canvas event ending after the refreshed window survives (Canvas is filtered by end time)', () => {
    const retreat = { ...ev('retreat', '2026-11-30T15:00:00Z', '2026-12-10T15:00:00Z'), provider: 'canvas' }
    // Loading November asks for Oct 26 – Dec 7; the server leaves the retreat out.
    const merged = mergeEventWindow([retreat], [], new Date('2026-10-26T00:00:00Z'), new Date('2026-12-07T00:00:00Z'))
    expect(merged).toEqual([retreat])
    // Refreshing December (Nov 24 – Jan 7), which fully contains it, still evicts it if deleted.
    expect(mergeEventWindow([retreat], [], new Date('2026-11-24T00:00:00Z'), new Date('2027-01-07T00:00:00Z'))).toEqual([])
  })
})
