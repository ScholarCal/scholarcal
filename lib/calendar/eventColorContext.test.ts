import { describe, expect, it } from 'vitest'
import { EventColorContext, emptyEventColorContext } from './eventColorContext'
import { derivedEventColor, stableColorForGroup } from './eventColors'

/**
 * The precedence chain. Each of these corresponds to a way colour was decided
 * inconsistently before: five branches of the unified events route each settled
 * it differently, and the shared-calendar branch put the calendar's colour ahead
 * of everything else.
 */

const HANNA = '11111111-1111-4111-8111-111111111111'
const ETHAN = '22222222-2222-4222-8222-222222222222'
const CALENDAR = 'cal-hanna-and-ethan'
const CALENDAR_GREEN = '#059669'

function context(overrides: Record<string, string> = {}) {
  return new EventColorContext(
    new Map([[CALENDAR, [HANNA, ETHAN]]]),
    new Map([
      [ETHAN, ['BSC1010', 'MAC2311', 'ENC1101']],
      [HANNA, ['CHM1045', 'PSY2012']],
    ]),
    new Map(Object.entries(overrides)),
  )
}

describe('precedence', () => {
  it('TC-ECC-01: a colour somebody chose beats everything', () => {
    const color = context({ BSC1010: '#123456' }).resolve({
      ownerId: ETHAN,
      storedColor: '#ff0000',
      title: 'BSC1010 Lecture',
      sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN,
      fallbackKey: 'BSC1010 Lecture',
    })
    expect(color).toBe('#ff0000')
  })

  it('TC-ECC-02: a pinned course colour beats the derived shade', () => {
    const color = context({ BSC1010: '#123456' }).resolve({
      ownerId: ETHAN,
      title: 'BSC1010 Lecture',
      sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN,
      fallbackKey: 'BSC1010 Lecture',
    })
    expect(color).toBe('#123456')
  })

  it('TC-ECC-03: the shared calendar colour no longer overrides the event', () => {
    // The original bug: every event on the calendar came out this one green.
    const color = context().resolve({
      ownerId: ETHAN,
      title: 'BSC1010 Lecture',
      sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN,
      fallbackKey: 'BSC1010 Lecture',
    })
    expect(color).not.toBe(CALENDAR_GREEN)
  })

  it('TC-ECC-04: the calendar colour still applies when nothing else does', () => {
    const color = context().resolve({
      sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN,
      fallbackKey: 'Anything',
    })
    expect(color).toBe(CALENDAR_GREEN)
  })

  it('TC-ECC-05: falls through to a stable hash with nothing to go on', () => {
    expect(context().resolve({ fallbackKey: 'canvas' })).toBe(stableColorForGroup('canvas'))
  })

  it('TC-ECC-06: a stored colour that cannot render is ignored', () => {
    // 3- and 8-digit hex break the alpha-suffix concatenation the web views use.
    const color = context().resolve({
      storedColor: '#abc',
      sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN,
      fallbackKey: 'x',
    })
    expect(color).toBe(CALENDAR_GREEN)
  })
})

describe('telling people and courses apart', () => {
  it('TC-ECC-07: two members of one calendar never share a colour', () => {
    const shared = context()
    const forEthan = shared.resolve({
      ownerId: ETHAN, title: 'CHM1045 Lab', sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN, fallbackKey: 'a',
    })
    const forHanna = shared.resolve({
      ownerId: HANNA, title: 'CHM1045 Lab', sharedCalendarId: CALENDAR,
      sharedCalendarColor: CALENDAR_GREEN, fallbackKey: 'a',
    })
    expect(forEthan).not.toBe(forHanna)
  })

  it('TC-ECC-08: one person’s courses are all different', () => {
    const shared = context()
    const colors = ['BSC1010 Lecture', 'MAC2311 Lecture', 'ENC1101 Seminar'].map((title) =>
      shared.resolve({
        ownerId: ETHAN, title, sharedCalendarId: CALENDAR,
        sharedCalendarColor: CALENDAR_GREEN, fallbackKey: title,
      }))
    expect(new Set(colors).size).toBe(3)
  })

  it('TC-ECC-09: the meetings of one course share a colour', () => {
    const shared = context()
    const lecture = shared.resolve({
      ownerId: ETHAN, title: 'MAC2311 Lecture', sharedCalendarId: CALENDAR, fallbackKey: 'l',
    })
    const discussion = shared.resolve({
      ownerId: ETHAN, title: 'MAC2311 Discussion', sharedCalendarId: CALENDAR, fallbackKey: 'd',
    })
    expect(lecture).toBe(discussion)
  })

  it('TC-ECC-10: an explicit course key is preferred over the title', () => {
    const shared = context()
    expect(shared.courseKeyFor({ courseKey: 'course_991', title: 'BSC1010 Lecture' }))
      .toBe('course_991')
  })
})

describe('personal events', () => {
  it('TC-ECC-11: a non-course personal event keeps its per-title colour', () => {
    // Deriving here would collapse a solo user's whole calendar onto one hue,
    // which would be a regression rather than a fix.
    const color = context().resolve({
      ownerId: ETHAN,
      title: 'Dentist appointment',
      fallbackKey: 'Dentist appointment',
    })
    expect(color).toBe(stableColorForGroup('Dentist appointment'))
  })

  it('TC-ECC-12: a course event off a shared calendar is still shaded', () => {
    const color = context().resolve({
      ownerId: ETHAN,
      title: 'BSC1010 Lecture',
      fallbackKey: 'BSC1010 Lecture',
    })
    expect(color).toBe(derivedEventColor({
      userId: ETHAN,
      courseKey: 'BSC1010',
      courseKeys: ['BSC1010', 'MAC2311', 'ENC1101'],
    }))
  })
})

describe('degraded lookups', () => {
  it('TC-ECC-13: still produces a colour with no roster or course list', () => {
    const color = emptyEventColorContext().resolve({
      ownerId: ETHAN,
      title: 'BSC1010 Lecture',
      sharedCalendarId: CALENDAR,
      fallbackKey: 'BSC1010 Lecture',
    })
    expect(color).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('TC-ECC-14: members stay distinct when the roster RPC fails', () => {
    // No calendar roster, but the request still knows whose events it returned.
    // Falling back to that keeps the guarantee; falling back to hashing would
    // give this particular pair of ids the same hue.
    const degraded = new EventColorContext(new Map(), new Map(), new Map(), [HANNA, ETHAN])
    const forEthan = degraded.resolve({ ownerId: ETHAN, title: 'CHM1045', sharedCalendarId: CALENDAR, fallbackKey: 'a' })
    const forHanna = degraded.resolve({ ownerId: HANNA, title: 'CHM1045', sharedCalendarId: CALENDAR, fallbackKey: 'a' })
    expect(forEthan).not.toBe(forHanna)
  })
})
