import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const share = vi.hoisted(() => vi.fn(async (_input: unknown) => undefined))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios' },
  registerPlugin: () => ({ shareNextEvent: share }),
}))

import { controlNextEvent, controlUpcomingEvents, CONTROL_UPCOMING_LIMIT, publishNextEvent } from './controlCenter'
import { countdownFor } from './pinnedCountdown'

const ios = (path: string) => readFileSync(join(__dirname, '../../../ios/App', path), 'utf8')
const now = Date.UTC(2026, 11, 11, 15)
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString()
const event = (id: string, hours: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Event ${id}`, start_time: at(hours), end_time: at(hours + 1), status: 'confirmed', ...extra,
})

// IOS-020: the Control Center "Next event" control and the "What's next"
// shortcut read a snapshot the app wrote. A single event went stale the moment
// it started: both said "Nothing scheduled" until the app was opened again.
describe('IOS-020 upcoming events shared with the controls', () => {
  it('TC-IOS020-01: shares the next upcoming timed events in start order, not just one', () => {
    const list = controlUpcomingEvents([event('c', 5), event('a', 1), event('allday', 2, { all_day: true }), event('b', 3), event('past', -1)], now)
    expect(list.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(controlNextEvent([event('c', 5), event('a', 1)], now)?.id).toBe('a')
  })

  it('TC-IOS020-02: keeps the 7-day horizon, caps the list and shares duplicate imports once', () => {
    const many = Array.from({ length: CONTROL_UPCOMING_LIMIT + 4 }, (_, i) => event(`e${i}`, i + 1))
    expect(controlUpcomingEvents(many, now)).toHaveLength(CONTROL_UPCOMING_LIMIT)
    expect(controlUpcomingEvents([event('far', 24 * 8)], now)).toEqual([])
    // The same class imported into two calendars (same title, same start minute).
    const dupes = controlUpcomingEvents([event('x', 2, { title: 'Physics Lecture' }), event('y', 2, { title: 'physics  lecture' }), event('z', 3)], now)
    expect(dupes.map((item) => item.id)).toEqual(['x', 'z'])
  })

  it('TC-IOS020-03: the app publishes the list with the first event, and an empty object when nothing is ahead', async () => {
    share.mockClear()
    await publishNextEvent([event('b', 3), event('a', 1)], now)
    const payload = share.mock.calls.at(-1)?.[0] as unknown as Record<string, unknown> & { upcoming: Array<{ id: string }> }
    expect(payload.id).toBe('a')
    expect(payload.upcoming.map((item) => item.id)).toEqual(['a', 'b'])
    await publishNextEvent([], now)
    expect(share).toHaveBeenLastCalledWith({})
  })

  it('TC-IOS020-04: the extension shows the first shared event that has not started yet', () => {
    const intents = ios('NextEvent/ScholarCalIntents.swift')
    expect(intents).toContain('static let upcomingKey = "scholarcal.upcomingEvents"')
    expect(intents).toMatch(/\[SharedNextEvent\]\.self/)
    expect(intents).toMatch(/\.filter \{ \$0\.starts > now \}/)
    const plugin = ios('App/NextEventPlugin.swift')
    expect(plugin).toContain('call.getArray("upcoming")')
  })

  it('TC-IOS020-05: the control shows the weekday when the event is not today', () => {
    expect(ios('NextEvent/ScholarCalIntents.swift')).toMatch(/var whenText: String[\s\S]*isDateInToday[\s\S]*weekday\(\.abbreviated\)/)
    const controls = ios('NextEvent/ScholarCalControls.swift')
    expect(controls).toContain('Text(next.whenText)')
    expect(controls).not.toContain('Text(next.starts, style: .time)')
  })
})

// IOS-021: owner rule (NTF-015): reminder and agenda titles carry the theme
// emoji from the one shared keyword map, never doubled.
describe('IOS-021 theme emoji on the native surfaces', () => {
  it('TC-IOS021-01: the shared next event title gets the theme emoji, never a second one', () => {
    const [exam, church, plain, own] = controlUpcomingEvents([
      event('exam', 1, { title: 'Calc midterm' }),
      event('church', 2, { title: 'Bible study' }),
      event('plain', 3, { title: 'Pick up keys' }),
      event('own', 4, { title: '🎉 Party' }),
    ], now)
    expect(exam.title).toBe('📝 Calc midterm')
    expect(church.title).toBe('✝️ Bible study')
    expect(plain.title).toBe('🗓️ Pick up keys')
    expect(own.title).toBe('🎉 Party')
    expect(controlNextEvent([event('m', 1, { title: 'Team meeting' })], now)?.title).toBe('🤝 Team meeting')
  })

  it('TC-IOS021-02: a pinned countdown carries the same emoji as the reminder (title, description, type)', () => {
    const base = { id: 'm1', provider: 'google' as const, start_time: at(2), status: 'confirmed', all_day: false }
    expect(countdownFor({ ...base, title: 'Bio class' }).title).toBe('📚 Bio class')
    expect(countdownFor({ ...base, title: 'Lab report', source_type_label: 'assignment' }).title).toBe('⏰ Lab report')
    expect(countdownFor({ ...base, title: 'Review', description: 'final exam prep' }).title).toBe('📝 Review')
    expect(countdownFor({ ...base, title: '📚 Already themed' }).title).toBe('📚 Already themed')
  })

  it('TC-IOS021-03: Siri speaks the title without the emoji', () => {
    const intents = ios('NextEvent/ScholarCalIntents.swift')
    expect(intents).toMatch(/var plainTitle: String/)
    expect(intents).toMatch(/var spoken: String[\s\S]*plainTitle/)
  })
})
