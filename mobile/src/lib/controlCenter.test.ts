import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_COMPOSE_TEXT, parseDeepLink } from './deepLinks'
import { controlNextEvent, sameSharedNextEvent } from './controlCenter'

// IOS-010: Control Center controls and App Shortcuts open scholarcal:// links.
describe('IOS-010 action deep links', () => {
  it('TC-IOS-CTL-01: scholarcal://record opens Meetings with the recording consent prompt', () => {
    expect(parseDeepLink('scholarcal://record')).toEqual({ tab: 'meetings', action: 'record' })
    expect(parseDeepLink('scholarcal://record/')).toEqual({ tab: 'meetings', action: 'record' })
  })

  it('TC-IOS-CTL-02: scholarcal://assistant opens the composer, prefilled when text is given', () => {
    expect(parseDeepLink('scholarcal://assistant')).toEqual({ tab: 'assistant', action: 'compose' })
    expect(parseDeepLink('scholarcal://assistant?text=Lunch%20with%20Sam%20Friday%20at%201'))
      .toEqual({ tab: 'assistant', action: 'compose', text: 'Lunch with Sam Friday at 1' })
    expect(parseDeepLink('scholarcal://assistant?text=%20%20')).toEqual({ tab: 'assistant', action: 'compose' })
  })

  it('TC-IOS-CTL-03: compose text is capped and stripped of control characters', () => {
    const long = 'a'.repeat(MAX_COMPOSE_TEXT + 50)
    expect(parseDeepLink(`scholarcal://assistant?text=${long}`)?.text).toHaveLength(MAX_COMPOSE_TEXT)
    expect(parseDeepLink('scholarcal://assistant?text=one%0Atwo%00three')?.text).toBe('one two three')
  })

  it('TC-IOS-CTL-04: scholarcal://agenda opens today on the calendar', () => {
    expect(parseDeepLink('scholarcal://agenda')).toEqual({ tab: 'calendar', action: 'agenda' })
  })

  it('TC-IOS-CTL-05: the next-event control opens the event through the existing event link', () => {
    expect(parseDeepLink('scholarcal://events/evt-42')).toEqual({ tab: 'calendar', entityId: 'evt-42' })
  })

  it('TC-IOS-CTL-06: web links never trigger the actions (only the app scheme does)', () => {
    expect(parseDeepLink('https://scholarcal.com/record')).toBeNull()
    expect(parseDeepLink('https://scholarcal.com/assistant?text=hi')).toBeNull()
    expect(parseDeepLink('https://scholarcal.com/agenda')).toBeNull()
    expect(parseDeepLink('scholarcal://record/now')).toBeNull()
    expect(parseDeepLink('scholarcal://unknown')).toBeNull()
  })
})

describe('IOS-010 next event shared with the controls', () => {
  const now = Date.UTC(2026, 10, 19, 15)
  const event = (id: string, hours: number, extra: Record<string, unknown> = {}) => ({
    id,
    title: `Event ${id}`,
    start_time: new Date(now + hours * 3_600_000).toISOString(),
    end_time: new Date(now + (hours + 1) * 3_600_000).toISOString(),
    status: 'confirmed',
    ...extra,
  })

  it('TC-IOS-CTL-07: picks the soonest upcoming timed event, skipping all-day, canceled and past ones', () => {
    const next = controlNextEvent([
      event('past', -1), event('allday', 0.5, { all_day: true }), event('gone', 0.75, { status: 'canceled' }),
      event('later', 5), event('soon', 2),
    ], now)
    // IOS-021: the title carries the theme emoji (default 🗓️).
    expect(next).toEqual({ id: 'soon', title: '🗓️ Event soon', starts: now + 2 * 3_600_000, ends: now + 3 * 3_600_000 })
  })

  it('TC-IOS-CTL-08: looks a week ahead (not just today) and returns null when nothing is scheduled', () => {
    expect(controlNextEvent([event('tue', 24 * 3)], now)?.id).toBe('tue')
    expect(controlNextEvent([event('far', 24 * 8)], now)).toBeNull()
    expect(controlNextEvent([], now)).toBeNull()
  })

  it('TC-IOS-CTL-09: an untitled event still reads sensibly; identical payloads are not re-published', () => {
    expect(controlNextEvent([event('x', 1, { title: '  ' })], now)?.title).toBe('🗓️ Untitled event')
    const a = controlNextEvent([event('a', 1)], now)
    expect(sameSharedNextEvent(a, controlNextEvent([event('a', 1)], now))).toBe(true)
    expect(sameSharedNextEvent(a, null)).toBe(false)
  })
})

describe('IOS-010 wiring', () => {
  const read = (path: string) => readFileSync(join(__dirname, path), 'utf8')

  it('TC-IOS-CTL-10: the record link only prompts; recording starts from the Start recording tap', () => {
    const meetings = read('../screens/MeetingsScreen.tsx')
    expect(meetings).toContain('useEffect(() => { if (recordRequest) setRecordPrompt(true) }, [recordRequest])')
    expect(meetings).toContain("onClick={() => { setRecordPrompt(false); void recorder.toggle() }}")
    expect(meetings).not.toMatch(/recordRequest\)\s*(void\s+)?recorder\.toggle/)
  })

  it('TC-IOS-CTL-11: App routes compose/agenda/record targets and cold-start launch URLs', () => {
    const app = read('../App.tsx')
    expect(app).toContain("if (next.action === 'compose')")
    expect(app).toContain('<AssistantScreen key={composeNonce}')
    expect(app).toContain("target.action === 'agenda'")
    expect(app).toContain("target.action === 'record'")
    expect(read('./native.ts')).toContain('App.getLaunchUrl()')
    expect(read('../screens/CalendarScreen.tsx')).toContain('void publishNextEvent(events)')
  })

  it('TC-IOS-CTL-12: controls, intents and the app share one App Group and the same URLs', () => {
    const ios = (path: string) => readFileSync(join(__dirname, '../../../ios/App', path), 'utf8')
    const intents = ios('NextEvent/ScholarCalIntents.swift')
    for (const url of ['scholarcal://record', 'scholarcal://assistant', 'scholarcal://agenda', 'scholarcal://events/']) {
      expect(intents).toContain(url)
    }
    expect(intents).toContain('group.com.scholarcal.app')
    expect(ios('App/App.entitlements')).toContain('group.com.scholarcal.app')
    expect(ios('NextEvent/NextEvent.entitlements')).toContain('group.com.scholarcal.app')
    expect(ios('App/NextEventPlugin.swift')).toContain('"shareNextEvent"')
    expect(ios('NextEvent/ScholarCalControls.swift')).toContain('ControlWidgetButton')
    expect(ios('App/ScholarCalShortcuts.swift')).toContain('AppShortcutsProvider')
  })
})
